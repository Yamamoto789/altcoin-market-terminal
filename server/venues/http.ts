export interface HttpRequest {
  method?: 'GET' | 'POST'
  url: string
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  /** Replaces JSON.parse for the response body. Transports without text may ignore it. */
  decode?: (body: string) => unknown
}

export interface HttpResponse<T> {
  data: T
  receivedAt: number
  latencyMs: number
}

export interface JsonHttpTransport {
  request<T>(request: HttpRequest): Promise<HttpResponse<T>>
}

export interface OriginRatePolicy {
  concurrency: number
  minIntervalMs: number
}

export interface FetchJsonTransportConfig {
  timeoutMs: number
  retryLimit: number
  retryBaseMs?: number
  retryMaxMs?: number
  jitterRatio?: number
  defaultOriginPolicy?: Partial<OriginRatePolicy>
  originPolicies?: Record<string, Partial<OriginRatePolicy>>
  circuitFailureThreshold?: number
  circuitCooldownMs?: number
}

export interface TransportOriginStatus {
  origin: string
  circuit: 'CLOSED' | 'OPEN' | 'HALF_OPEN'
  consecutiveFailures: number
  inFlight: number
  queued: number
  lastRequestAt: number | null
  lastSuccessfulAt: number | null
  lastFailureAt: number | null
  lastError: string | null
  circuitOpenedAt: number | null
  totalRequests: number
  totalAttempts: number
  totalSuccesses: number
  totalFailures: number
  totalRetries: number
  circuitRejections: number
}

const finiteEnv = (value: string | undefined, fallback: number, minimum: number): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback
}

export function venueHttpConfigFromEnv(
  base: Pick<FetchJsonTransportConfig, 'timeoutMs' | 'retryLimit'>,
  env: NodeJS.ProcessEnv = process.env,
): FetchJsonTransportConfig {
  const concurrency = finiteEnv(env.VENUE_HTTP_CONCURRENCY, 4, 1)
  const minIntervalMs = finiteEnv(env.VENUE_HTTP_MIN_INTERVAL_MS, 25, 0)
  const policy = (venue: string) => ({
    concurrency: finiteEnv(env[`VENUE_HTTP_CONCURRENCY_${venue}`], concurrency, 1),
    minIntervalMs: finiteEnv(env[`VENUE_HTTP_MIN_INTERVAL_MS_${venue}`], minIntervalMs, 0),
  })
  const binance = policy('BINANCE'), okx = policy('OKX'), bybit = policy('BYBIT'), hyperliquid = policy('HYPERLIQUID')
  return {
    timeoutMs: finiteEnv(env.VENUE_HTTP_TIMEOUT_MS, base.timeoutMs, 1),
    retryLimit: Math.floor(finiteEnv(env.VENUE_HTTP_RETRY_LIMIT, base.retryLimit, 0)),
    retryBaseMs: finiteEnv(env.VENUE_HTTP_RETRY_BASE_MS, 250, 0),
    retryMaxMs: finiteEnv(env.VENUE_HTTP_RETRY_MAX_MS, 4_000, 0),
    jitterRatio: finiteEnv(env.VENUE_HTTP_JITTER_RATIO, 0.2, 0),
    defaultOriginPolicy: { concurrency, minIntervalMs },
    originPolicies: {
      'https://fapi.binance.com': binance,
      'https://dapi.binance.com': binance,
      'https://api.binance.com': binance,
      'https://www.okx.com': okx,
      'https://api.bybit.com': bybit,
      'https://api.hyperliquid.xyz': hyperliquid,
    },
    circuitFailureThreshold: Math.floor(finiteEnv(env.VENUE_HTTP_CIRCUIT_FAILURES, 5, 1)),
    circuitCooldownMs: finiteEnv(env.VENUE_HTTP_CIRCUIT_COOLDOWN_MS, 30_000, 1),
  }
}

export class VenueHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly target: string,
    message: string,
    public readonly retryAfterMs: number | null = null,
  ) {
    super(message)
    this.name = 'VenueHttpError'
  }
}

export class VenueCircuitOpenError extends Error {
  constructor(public readonly origin: string, public readonly retryAt: number) {
    super(`Circuit open for ${origin} until ${retryAt}`)
    this.name = 'VenueCircuitOpenError'
  }
}

interface TransportDependencies {
  fetch: typeof fetch
  now: () => number
  sleep: (milliseconds: number) => Promise<void>
  random: () => number
}

interface OriginRuntime extends TransportOriginStatus {
  active: number
  queue: (() => void)[]
  halfOpenProbe: boolean
  retryNotBefore: number
}

const defaultSleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds))

const parseRetryAfterMs = (response: Response, now: number): number | null => {
  const value = response.headers.get('retry-after')
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds * 1_000)
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : null
}

export class FetchJsonTransport implements JsonHttpTransport {
  private readonly dependencies: TransportDependencies
  private readonly runtimes = new Map<string, OriginRuntime>()
  private readonly retryBaseMs: number
  private readonly retryMaxMs: number
  private readonly jitterRatio: number
  private readonly circuitFailureThreshold: number
  private readonly circuitCooldownMs: number

  constructor(
    private readonly config: FetchJsonTransportConfig,
    dependencies: Partial<TransportDependencies> = {},
  ) {
    this.dependencies = { fetch, now: Date.now, sleep: defaultSleep, random: Math.random, ...dependencies }
    this.retryBaseMs = Math.max(0, config.retryBaseMs ?? 250)
    this.retryMaxMs = Math.max(this.retryBaseMs, config.retryMaxMs ?? 4_000)
    this.jitterRatio = Math.max(0, Math.min(1, config.jitterRatio ?? 0.2))
    this.circuitFailureThreshold = Math.max(1, Math.floor(config.circuitFailureThreshold ?? 5))
    this.circuitCooldownMs = Math.max(1, config.circuitCooldownMs ?? 30_000)
  }

  async request<T>(request: HttpRequest): Promise<HttpResponse<T>> {
    const url = new URL(request.url)
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
    const runtime = this.runtime(url.origin)
    runtime.totalRequests += 1
    return this.withOriginSlot(runtime, async () => {
      let lastError: Error | null = null
      for (let attempt = 0; attempt <= this.config.retryLimit; attempt += 1) {
        await this.enforceInterval(runtime, attempt)
        const startedAt = this.dependencies.now()
        runtime.totalAttempts += 1
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs)
        try {
          const response = await this.dependencies.fetch(url, {
            method: request.method ?? 'GET', signal: controller.signal,
            headers: { Accept: 'application/json', ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
            ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
          })
          if (!response.ok) {
            const text = (await response.text()).slice(0, 300)
            throw new VenueHttpError(response.status, url.origin, `${response.status} ${url.pathname}: ${text}`,
              parseRetryAfterMs(response, this.dependencies.now()))
          }
          const data = (request.decode ? request.decode(await response.text()) : await response.json()) as T
          const receivedAt = this.dependencies.now()
          runtime.totalSuccesses += 1
          this.recordSuccess(runtime, receivedAt)
          return { data, receivedAt, latencyMs: receivedAt - startedAt }
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error))
          const permanent = error instanceof VenueHttpError && error.status < 500 && ![408, 418, 429].includes(error.status)
          const limited = error instanceof VenueHttpError && (error.status === 418 || error.status === 429)
          const serverDelay = error instanceof VenueHttpError ? error.retryAfterMs : null
          const delay = serverDelay ?? (limited && error.status === 418 ? this.circuitCooldownMs : this.backoff(attempt))
          if (limited) runtime.retryNotBefore = Math.max(runtime.retryNotBefore, this.dependencies.now() + delay)
          if (permanent || attempt >= this.config.retryLimit || delay > this.retryMaxMs) {
            runtime.totalFailures += 1
            if (permanent) this.recordSuccess(runtime, this.dependencies.now())
            else this.recordFailure(runtime, lastError)
            throw lastError
          }
          runtime.totalRetries += 1
          if (!limited) await this.dependencies.sleep(delay)
        } finally {
          clearTimeout(timeout)
        }
      }
      throw lastError ?? new Error(`Venue request failed: ${request.url}`)
    })
  }

  status(): TransportOriginStatus[] {
    const now = this.dependencies.now()
    return [...this.runtimes.values()].map((runtime) => ({
      origin: runtime.origin,
      circuit: now < runtime.retryNotBefore ? 'OPEN' : runtime.circuit === 'OPEN' && runtime.circuitOpenedAt !== null
        && now - runtime.circuitOpenedAt >= this.circuitCooldownMs ? 'HALF_OPEN' : runtime.circuit,
      consecutiveFailures: runtime.consecutiveFailures,
      inFlight: runtime.active,
      queued: runtime.queue.length,
      lastRequestAt: runtime.lastRequestAt,
      lastSuccessfulAt: runtime.lastSuccessfulAt,
      lastFailureAt: runtime.lastFailureAt,
      lastError: runtime.lastError,
      circuitOpenedAt: runtime.circuitOpenedAt,
      totalRequests: runtime.totalRequests, totalAttempts: runtime.totalAttempts,
      totalSuccesses: runtime.totalSuccesses, totalFailures: runtime.totalFailures,
      totalRetries: runtime.totalRetries, circuitRejections: runtime.circuitRejections,
    })).sort((a, b) => a.origin.localeCompare(b.origin))
  }

  private runtime(origin: string): OriginRuntime {
    const existing = this.runtimes.get(origin)
    if (existing) return existing
    const runtime: OriginRuntime = {
      origin, circuit: 'CLOSED', consecutiveFailures: 0, inFlight: 0, queued: 0,
      lastRequestAt: null, lastSuccessfulAt: null, lastFailureAt: null, lastError: null,
      circuitOpenedAt: null, active: 0, queue: [], halfOpenProbe: false, retryNotBefore: 0,
      totalRequests: 0, totalAttempts: 0, totalSuccesses: 0, totalFailures: 0,
      totalRetries: 0, circuitRejections: 0,
    }
    this.runtimes.set(origin, runtime)
    return runtime
  }

  private policy(origin: string): OriginRatePolicy {
    const defaults = this.config.defaultOriginPolicy ?? {}
    const override = this.config.originPolicies?.[origin] ?? {}
    return {
      concurrency: Math.max(1, Math.floor(override.concurrency ?? defaults.concurrency ?? 4)),
      minIntervalMs: Math.max(0, override.minIntervalMs ?? defaults.minIntervalMs ?? 0),
    }
  }

  private async withOriginSlot<T>(runtime: OriginRuntime, operation: () => Promise<T>): Promise<T> {
    const concurrency = this.policy(runtime.origin).concurrency
    if (runtime.active >= concurrency) await new Promise<void>((resolve) => runtime.queue.push(resolve))
    else runtime.active += 1
    try { return await operation() } finally {
      const next = runtime.queue.shift()
      if (next) next()
      else runtime.active -= 1
    }
  }

  private async enforceInterval(runtime: OriginRuntime, attempt: number): Promise<void> {
    const interval = this.policy(runtime.origin).minIntervalMs
    // Reserve starts atomically. Other requests can extend a ban while this one sleeps.
    for (;;) {
      const now = this.dependencies.now()
      if (runtime.retryNotBefore - now > this.retryMaxMs) {
        runtime.circuitRejections += 1
        throw new VenueCircuitOpenError(runtime.origin, runtime.retryNotBefore)
      }
      const nextStart = runtime.lastRequestAt === null ? now : runtime.lastRequestAt + interval
      const wait = Math.max(nextStart, runtime.retryNotBefore) - now
      if (wait <= 0) {
        if (attempt === 0 || runtime.circuit === 'OPEN') this.assertCircuit(runtime)
        runtime.lastRequestAt = now
        return
      }
      await this.dependencies.sleep(wait)
    }
  }

  private assertCircuit(runtime: OriginRuntime): void {
    if (runtime.circuit === 'HALF_OPEN' && runtime.halfOpenProbe) {
      runtime.circuitRejections += 1
      throw new VenueCircuitOpenError(runtime.origin, (runtime.circuitOpenedAt ?? this.dependencies.now()) + this.circuitCooldownMs)
    }
    if (runtime.circuit !== 'OPEN' || runtime.circuitOpenedAt === null) return
    const retryAt = runtime.circuitOpenedAt + this.circuitCooldownMs
    if (this.dependencies.now() < retryAt) {
      runtime.circuitRejections += 1
      throw new VenueCircuitOpenError(runtime.origin, retryAt)
    }
    if (runtime.halfOpenProbe) {
      runtime.circuitRejections += 1
      throw new VenueCircuitOpenError(runtime.origin, retryAt)
    }
    runtime.circuit = 'HALF_OPEN'
    runtime.halfOpenProbe = true
  }

  private recordSuccess(runtime: OriginRuntime, at: number): void {
    runtime.circuit = 'CLOSED'
    runtime.halfOpenProbe = false
    runtime.consecutiveFailures = 0
    runtime.lastSuccessfulAt = at
    runtime.lastError = null
    runtime.circuitOpenedAt = null
  }

  private recordFailure(runtime: OriginRuntime, error: Error): void {
    const at = this.dependencies.now()
    const halfOpen = runtime.circuit === 'HALF_OPEN'
    runtime.halfOpenProbe = false
    runtime.consecutiveFailures += 1
    runtime.lastFailureAt = at
    runtime.lastError = error.message
    if (runtime.consecutiveFailures >= this.circuitFailureThreshold || halfOpen) {
      runtime.circuit = 'OPEN'
      runtime.circuitOpenedAt = at
    }
  }

  private backoff(attempt: number): number {
    const base = Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** attempt)
    const jitter = base * this.jitterRatio * (this.dependencies.random() * 2 - 1)
    return Math.min(this.retryMaxMs, Math.max(0, Math.round(base + jitter)))
  }
}
