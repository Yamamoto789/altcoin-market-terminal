export interface HttpRequest {
  method?: 'GET' | 'POST'
  url: string
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
}

export interface HttpResponse<T> {
  data: T
  receivedAt: number
  latencyMs: number
}

export interface JsonHttpTransport {
  request<T>(request: HttpRequest): Promise<HttpResponse<T>>
}

export interface FetchJsonTransportConfig {
  timeoutMs: number
  retryLimit: number
}

export class VenueHttpError extends Error {
  constructor(public readonly status: number, public readonly target: string, message: string) {
    super(message)
    this.name = 'VenueHttpError'
  }
}

export class FetchJsonTransport implements JsonHttpTransport {
  constructor(private readonly config: FetchJsonTransportConfig) {}

  async request<T>(request: HttpRequest): Promise<HttpResponse<T>> {
    const url = new URL(request.url)
    for (const [key, value] of Object.entries(request.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }
    let lastError: Error | null = null
    for (let attempt = 0; attempt <= this.config.retryLimit; attempt += 1) {
      const startedAt = Date.now()
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs)
      try {
        const response = await fetch(url, {
          method: request.method ?? 'GET', signal: controller.signal,
          headers: { Accept: 'application/json', ...(request.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
          ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        })
        if (!response.ok) {
          const text = (await response.text()).slice(0, 300)
          throw new VenueHttpError(response.status, url.origin, `${response.status} ${url.pathname}: ${text}`)
        }
        const receivedAt = Date.now()
        return { data: await response.json() as T, receivedAt, latencyMs: receivedAt - startedAt }
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        const permanent = error instanceof VenueHttpError && error.status < 500 && ![408, 418, 429].includes(error.status)
        if (permanent || attempt >= this.config.retryLimit) throw lastError
        await new Promise((resolve) => setTimeout(resolve, Math.min(4_000, 250 * 2 ** attempt)))
      } finally {
        clearTimeout(timeout)
      }
    }
    throw lastError ?? new Error(`Venue request failed: ${request.url}`)
  }
}
