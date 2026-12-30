import { VenueRegimeMonitor } from '../domain/regimeEvidence.ts'
import type { StorageRepositories, VenueId } from '../storage/types.ts'
import type {
  NormalizedDepth, NormalizedFunding, NormalizedInstrument, NormalizedOpenInterest,
  NormalizedReferencePrice, NormalizedTicker, NormalizedTopOfBook, VenueAdapter, VenueHealth,
} from './types.ts'
import { ResilientVenueStream, type ResilientStreamConfig } from './resilientStream.ts'
import { venueStreamProtocols } from './streamProtocols.ts'
import { browserWebSocketFactory, type VenueStreamProtocol, type VenueStreamSnapshot, type WebSocketFactory } from './streamTypes.ts'
import { operationalLog } from '../observability/operationalLog.ts'
import { VenueDepthStream, type DepthRecorder } from './l2Stream.ts'
import { supportsL2 } from './l2Protocol.ts'
import { venueCore } from '../compute/venueCore.ts'

export interface VenueInstrumentFeed {
  instrument: NormalizedInstrument
  ticker: NormalizedTicker | null
  funding: NormalizedFunding | null
  openInterest: NormalizedOpenInterest | null
  markPrice: NormalizedReferencePrice | null
  indexPrice: NormalizedReferencePrice | null
  depth: NormalizedDepth | null
  l2?: NonNullable<ReturnType<VenueDepthStream['get']>>['status']
  topOfBook: NormalizedTopOfBook | null
  observedAt: number | null
  errors: string[]
}

export interface VenueFeedStatus {
  venue: VenueId
  health: VenueHealth
  failureCount: number
  instrumentsDiscovered: number
  instrumentsTracked: number
  restLastSuccessfulAt: number | null
  streamLastMessageAt: number | null
  reconnectAttempt: number
}

export interface MultiVenueFeedSnapshot {
  computedAt: number
  venues: VenueFeedStatus[]
  feeds: VenueInstrumentFeed[]
}

export interface MultiVenueFeedConfig {
  record?: DepthRecorder
  restPollMs: number
  trackedBases: string[]
  depthLimit: number
  l2: boolean
  l2StaleMs: number
  hyperliquidSnapshots: boolean
  stream: Partial<ResilientStreamConfig>
}

const DEFAULT_CONFIG: MultiVenueFeedConfig = {
  restPollMs: 60_000,
  trackedBases: ['BTC'],
  depthLimit: 20,
  l2: true,
  l2StaleMs: 5000,
  hyperliquidSnapshots: false,
  stream: {},
}

export function multiVenueFeedConfigFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<MultiVenueFeedConfig> {
  const restPollMs = Number(env.VENUE_REST_POLL_MS ?? DEFAULT_CONFIG.restPollMs)
  const staleMs = Number(env.VENUE_L2_STALE_MS)
  const trackedBases = (env.VENUE_TRACKED_BASES ?? DEFAULT_CONFIG.trackedBases.join(','))
    .split(',').map((value) => value.trim().toUpperCase()).filter(Boolean)
  return {
    l2: env.VENUE_L2_ENABLED !== 'false',
    l2StaleMs: Number.isSafeInteger(staleMs) && staleMs > 0 ? staleMs : DEFAULT_CONFIG.l2StaleMs,
    hyperliquidSnapshots: env.HYPERLIQUID_L2_MODE === 'snapshot',
    restPollMs: Number.isFinite(restPollMs) && restPollMs >= 5_000 ? restPollMs : DEFAULT_CONFIG.restPollMs,
    trackedBases: trackedBases.length > 0 ? [...new Set(trackedBases)] : DEFAULT_CONFIG.trackedBases,
  }
}

interface VenueRuntime {
  adapter: VenueAdapter
  protocol: VenueStreamProtocol | null
  instruments: NormalizedInstrument[]
  selected: NormalizedInstrument[]
  feeds: Map<string, VenueInstrumentFeed>
  books: Map<string, VenueDepthStream>
  stream: ResilientVenueStream | null
  streamSnapshot: VenueStreamSnapshot | null
  restLastSuccessfulAt: number | null
  restError: string | null
  failureCount: number
  lastPersistedSignature: string | null
}

const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error)

function selectTracked(instruments: NormalizedInstrument[], bases: ReadonlySet<string>): NormalizedInstrument[] {
  const preference = (instrument: NormalizedInstrument) =>
    (instrument.marketType === 'PERPETUAL' ? 0 : instrument.marketType === 'SPOT' ? 1 : 2)
    + (instrument.quote === 'USDT' ? 0 : instrument.quote === 'USDC' ? 0.1 : 0.2)
    + (instrument.status === 'TRADING' ? 0 : 10)
  const byBase = new Map<string, NormalizedInstrument[]>()
  for (const instrument of instruments) {
    if (instrument.status !== 'TRADING' || !bases.has(instrument.base)) continue
    const entries = byBase.get(instrument.base) ?? []
    entries.push(instrument)
    byBase.set(instrument.base, entries)
  }
  return [...byBase.values()].flatMap((entries) => entries.sort((a, b) => preference(a) - preference(b)).slice(0, 1))
}

export class MultiVenueFeedManager {
  // Resolving the engine here reports a missing or outdated module at startup.
  readonly computeEngine = venueCore() ? 'rust-wasm' : 'ts'
  private monitor = new VenueRegimeMonitor()
  regimeEvidence() { return this.monitor.read(this.now(), this.config.restPollMs) }
  private readonly config: MultiVenueFeedConfig
  private readonly runtimes: VenueRuntime[]
  private timer: ReturnType<typeof setInterval> | null = null
  private started = false
  private refreshing: Promise<void> | null = null
  private refreshCycles = 0
  private lastRefreshStartedAt: number | null = null
  private lastRefreshCompletedAt: number | null = null
  private lastRefreshDurationMs: number | null = null
  private storageWrites = 0
  private storageWriteFailures = 0
  private storageLastError: string | null = null

  constructor(
    adapters: VenueAdapter[],
    private readonly storage: StorageRepositories | null = null,
    config: Partial<MultiVenueFeedConfig> = {},
    private readonly socketFactory: WebSocketFactory = browserWebSocketFactory,
    protocols: VenueStreamProtocol[] = venueStreamProtocols(),
    private readonly now: () => number = Date.now,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config, stream: { ...DEFAULT_CONFIG.stream, ...config.stream } }
    const protocolByVenue = new Map(protocols.map((protocol) => [protocol.venue, protocol]))
    this.runtimes = adapters.map((adapter) => ({
      adapter, protocol: protocolByVenue.get(adapter.venue) ?? null, instruments: [], selected: [], feeds: new Map(),
      books: new Map(), stream: null, streamSnapshot: null, restLastSuccessfulAt: null, restError: null, failureCount: 0,
      lastPersistedSignature: null,
    }))
  }

  async start(): Promise<void> {
    if (this.started) return
    this.started = true
    await this.refresh()
    if (!this.started) return
    this.timer = setInterval(() => void this.refresh(), this.config.restPollMs)
  }

  stop(): void {
    this.started = false
    this.monitor = new VenueRegimeMonitor()
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    for (const runtime of this.runtimes) {
      for (const stream of new Set(runtime.books.values())) stream.stop()
      runtime.books.clear()
      runtime.stream?.stop()
      runtime.stream = null
    }
  }

  async refresh(): Promise<void> {
    if (this.refreshing) return this.refreshing
    const startedAt = this.now()
    this.lastRefreshStartedAt = startedAt
    this.refreshCycles += 1
    const monitor = this.monitor
    const spots = new Map<string, NormalizedTicker>()
    this.refreshing = Promise.allSettled(this.runtimes.map(runtime => this.refreshVenue(runtime, spots))).then(() => undefined)
    try {
      await this.refreshing
    } finally {
      this.lastRefreshCompletedAt = this.now()
      this.lastRefreshDurationMs = this.lastRefreshCompletedAt - startedAt
      this.refreshing = null
      const snapshot = this.snapshot()
      monitor.observe(snapshot.feeds, spots, snapshot.computedAt, this.config.restPollMs)
      operationalLog('INFO', 'venue_collection.completed', {
        durationMs: this.lastRefreshDurationMs,
        venues: snapshot.venues.map((venue) => ({
          venue: venue.venue, state: venue.health.state, discovered: venue.instrumentsDiscovered,
          tracked: venue.instrumentsTracked, failures: venue.failureCount,
        })),
      })
    }
  }

  snapshot(): MultiVenueFeedSnapshot {
    // Frames can still be queued from this event-loop turn.
    for (const runtime of this.runtimes) runtime.stream?.flush()
    const computedAt = this.now()
    const venues = this.runtimes.map((runtime) => this.status(runtime, computedAt)).sort((a, b) => a.venue.localeCompare(b.venue))
    const feeds = this.runtimes.flatMap(runtime => [...runtime.feeds.values()].map(feed => {
      const { id, venueSymbol } = feed.instrument
      const live = runtime.books.get(id)?.get(venueSymbol, computedAt)
      const quote = runtime.streamSnapshot?.quotes.find(row => row.instrumentId === id) ?? feed.topOfBook
      // Use prices and sizes from the same book revision for the spread and
      // the fill simulation. The ticker stream can still report an indicative
      // spread during resync, but there is no depth to price an execution.
      if (!live) return { ...feed, topOfBook: quote }
      const { depth, status: l2 } = live
      const topOfBook = depth ? {
        instrumentId: id, venue: depth.venue, venueSymbol, observedAt: depth.knownAt,
        bid: depth.bids[0].price, ask: depth.asks[0].price,
        bidSize: depth.bids[0].quantity, askSize: depth.asks[0].quantity,
      } : quote
      return { ...feed, depth, l2, topOfBook, observedAt: Math.max(feed.observedAt ?? 0, depth?.knownAt ?? 0) || null }
    })).sort((a, b) => a.instrument.id.localeCompare(b.instrument.id))
    return { computedAt, venues, feeds }
  }

  instruments(venue?: VenueId): NormalizedInstrument[] {
    return this.runtimes.filter((runtime) => venue === undefined || runtime.adapter.venue === venue)
      .flatMap((runtime) => runtime.instruments).sort((a, b) => a.id.localeCompare(b.id))
  }

  capabilities() {
    return Object.fromEntries(this.runtimes.map((runtime) => [runtime.adapter.venue, { ...runtime.adapter.capabilities }]))
  }

  operationalStatus() {
    const snapshot = this.snapshot()
    return {
      started: this.started, refreshing: this.refreshing !== null, refreshIntervalMs: this.config.restPollMs,
      refreshCycles: this.refreshCycles, lastRefreshStartedAt: this.lastRefreshStartedAt,
      lastRefreshCompletedAt: this.lastRefreshCompletedAt, lastRefreshDurationMs: this.lastRefreshDurationMs,
      coverage: {
        venues: snapshot.venues.length,
        discovered: snapshot.venues.reduce((sum, venue) => sum + venue.instrumentsDiscovered, 0),
        tracked: snapshot.venues.reduce((sum, venue) => sum + venue.instrumentsTracked, 0),
        feeds: snapshot.feeds.length,
      },
      storage: { writes: this.storageWrites, writeFailures: this.storageWriteFailures, lastError: this.storageLastError },
      computeEngine: this.computeEngine,
      l2: snapshot.feeds.flatMap(feed => feed.l2 ? [feed.l2] : []),
      ingestion: this.runtimes.flatMap(({ adapter, stream }) => stream ? [{ venue: adapter.venue, ...stream.ingestion() }] : []),
    }
  }

  private async refreshVenue(runtime: VenueRuntime, spots: Map<string, NormalizedTicker>): Promise<void> {
    try {
      if (runtime.selected.length === 0) {
        const discovered = await runtime.adapter.getInstruments()
        if (discovered.status === 'UNSUPPORTED') throw new Error(discovered.reason)
        runtime.instruments = discovered.data
        runtime.selected = selectTracked(runtime.instruments, new Set(this.config.trackedBases.map((base) => base.toUpperCase())))
        if (runtime.selected.length === 0) throw new Error('no configured instruments discovered')
        for (const instrument of runtime.selected) runtime.feeds.set(instrument.id, {
          instrument, ticker: null, funding: null, openInterest: null, markPrice: null, indexPrice: null,
          depth: null, topOfBook: null, observedAt: null, errors: [],
        })
      }
      this.ensureStream(runtime)
      // A spot comparison must match the perpetual by venue, base and quote.
      // Its absence never downgrades or replaces the primary feed.
      const [successes] = await Promise.all([
        Promise.all(runtime.selected.map(instrument => this.refreshInstrument(runtime, instrument))),
        Promise.allSettled(runtime.selected.map(async instrument => {
          if (instrument.marketType !== 'PERPETUAL') return
          const spot = runtime.instruments.find(s => s.marketType === 'SPOT' && s.status === 'TRADING'
            && s.base === instrument.base && s.quote === instrument.quote && s.venue === instrument.venue)
          if (!spot) return
          const result = await runtime.adapter.getTicker(spot)
          if (result.status === 'SUPPORTED' && result.data.instrumentId === spot.id) spots.set(instrument.id, result.data)
        })),
      ])
      if (!successes.some(Boolean)) throw new Error('no successful REST market data responses')
      runtime.restLastSuccessfulAt = this.now()
      runtime.restError = null
    } catch (error) {
      runtime.failureCount += 1
      runtime.restError = errorMessage(error)
    }
    this.persistHealth(runtime)
  }

  private async refreshInstrument(runtime: VenueRuntime, instrument: NormalizedInstrument): Promise<boolean> {
    const results = await Promise.allSettled([
      runtime.adapter.getTicker(instrument), runtime.adapter.getFunding(instrument), runtime.adapter.getOpenInterest(instrument),
      runtime.adapter.getMarkPrice(instrument), runtime.adapter.getIndexPrice(instrument),
      runtime.books.has(instrument.id) ? null : runtime.adapter.getDepth(instrument, this.config.depthLimit),
    ])
    const errors: string[] = []
    const capability = <T>(index: number): T | null => {
      const settled = results[index]
      if (settled.status === 'rejected') { errors.push(errorMessage(settled.reason)); return null }
      return settled.value?.status === 'SUPPORTED' ? settled.value.data as T : null
    }
    const ticker = capability<NormalizedTicker>(0)
    const funding = capability<NormalizedFunding>(1)
    const openInterest = capability<NormalizedOpenInterest>(2)
    const markPrice = capability<NormalizedReferencePrice>(3)
    const indexPrice = capability<NormalizedReferencePrice>(4)
    const depth = capability<NormalizedDepth>(5)
    const previous = runtime.feeds.get(instrument.id)!
    const observedAt = Math.max(
      ticker?.observedAt ?? 0, funding?.knownAt ?? 0, openInterest?.knownAt ?? 0,
      markPrice?.knownAt ?? 0, indexPrice?.knownAt ?? 0, depth?.knownAt ?? 0,
    ) || null
    runtime.feeds.set(instrument.id, {
      instrument,
      ticker: ticker ?? previous.ticker,
      funding,
      openInterest: openInterest ?? previous.openInterest,
      markPrice: markPrice ?? previous.markPrice,
      indexPrice: indexPrice ?? previous.indexPrice,
      depth,
      topOfBook: previous.topOfBook,
      observedAt,
      errors,
    })
    return results.some(result => result.status === 'fulfilled' && result.value?.status === 'SUPPORTED')
  }

  private ensureStream(runtime: VenueRuntime): void {
    if (!this.started || runtime.stream || !runtime.protocol || runtime.selected.length === 0) return
    runtime.stream = new ResilientVenueStream(
      runtime.protocol, runtime.selected, this.socketFactory, this.config.stream, this.now,
      (snapshot) => {
        runtime.streamSnapshot = snapshot
        this.persistHealth(runtime)
      },
    )
    runtime.stream.start()
    if (!this.config.l2) return
    const supported = runtime.selected.filter(supportsL2)
    for (let offset = 0; offset < supported.length; offset += 20) {
      const instruments = supported.slice(offset, offset + 20)
      const stream = new VenueDepthStream({
        instruments, protocol: runtime.protocol, adapter: runtime.adapter, factory: this.socketFactory,
        config: this.config.stream, now: this.now, limit: this.config.depthLimit, staleMs: this.config.l2StaleMs,
        snapshotOnly: this.config.hyperliquidSnapshots, record: this.config.record,
      })
      for (const instrument of instruments) runtime.books.set(instrument.id, stream)
      stream.start()
    }
  }

  private status(runtime: VenueRuntime, observedAt: number): VenueFeedStatus {
    const stream = runtime.streamSnapshot
    let health: VenueHealth
    if (!runtime.protocol) health = { venue: runtime.adapter.venue, state: 'UNSUPPORTED', observedAt, lastSuccessfulAt: runtime.restLastSuccessfulAt, latencyMs: null, error: 'stream protocol unsupported' }
    else if (stream) health = { ...stream.health, observedAt, error: stream.health.error ?? runtime.restError }
    else health = {
      venue: runtime.adapter.venue, state: runtime.restError ? 'DEGRADED' : 'DISCONNECTED', observedAt,
      lastSuccessfulAt: runtime.restLastSuccessfulAt, latencyMs: null, error: runtime.restError,
    }
    if (health.state === 'CONNECTED' && runtime.restError) health = { ...health, state: 'DEGRADED', error: runtime.restError }
    return {
      venue: runtime.adapter.venue, health, failureCount: runtime.failureCount + (stream?.failureCount ?? 0),
      instrumentsDiscovered: runtime.instruments.length, instrumentsTracked: runtime.selected.length,
      restLastSuccessfulAt: runtime.restLastSuccessfulAt, streamLastMessageAt: stream?.lastMessageAt ?? null,
      reconnectAttempt: stream?.reconnectAttempt ?? 0,
    }
  }

  private persistHealth(runtime: VenueRuntime): void {
    if (!this.storage) return
    const status = this.status(runtime, this.now())
    const signature = `${status.health.state}|${status.health.error ?? ''}|${status.failureCount}`
    if (signature === runtime.lastPersistedSignature) return
    try {
      this.storage.venueHealth.record({
        venue: status.venue, observedAt: status.health.observedAt, state: status.health.state,
        lastSuccessfulAt: status.health.lastSuccessfulAt, failureCount: status.failureCount,
        details: {
          error: status.health.error, instrumentsDiscovered: status.instrumentsDiscovered,
          instrumentsTracked: status.instrumentsTracked, restLastSuccessfulAt: status.restLastSuccessfulAt,
          streamLastMessageAt: status.streamLastMessageAt, reconnectAttempt: status.reconnectAttempt,
        },
      })
      runtime.lastPersistedSignature = signature
      this.storageWrites += 1
      this.storageLastError = null
    } catch (error) {
      this.storageWriteFailures += 1
      this.storageLastError = errorMessage(error)
      operationalLog('ERROR', 'storage.venue_health_persistence_failed', { venue: status.venue, error: this.storageLastError })
    }
  }
}
