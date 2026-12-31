import type {
  ArbitrageKind, ArbitrageOpportunity, FeedStatus, HealthStatus, MarketEvent, MarketMapPoint,
  OverviewSnapshot, QuadrantAggregate, RecoveryAsset, RotationPage, RotationQuery,
  RotationRepository, Sector, Snapshot, SymbolDetail,
} from '@contracts/types'
import type {
  AlertEvent, AlertRule, ArchivedStructure, AlwaysOnMarketStatus, AlwaysOnSymbol, DataQualitySnapshot,
  MarketBreadthSnapshot, MarketStressSnapshot, OperationsSnapshot, Opportunity,
  OpportunityKind, OpportunityStatus, RelativeValueSnapshot, StructureDetail,
  StructureMarket, TerminalSnapshot, VenueBook, VenueStatus, L3Snapshot, BookLevel, BookHistory, RecordedFrame, ReplayCursor,
} from './terminal-types'
import { ApiError } from './errors'

/** Longer than any healthy cached read; short enough that a hung backend is reported. */
export const REQUEST_TIMEOUT_MS = 15_000

interface ApiErrorBody { error?: { code?: string; message?: string } }

// Treat a truncated 200 response as a failed health check before recording
// a successful heartbeat. The shell reads these fields on every route.
function validateHealth(health: HealthStatus | null) {
  if (!health?.universe || typeof health.ok !== 'boolean' || typeof health.ready !== 'boolean' ||
      (health.computedAt !== null && !Number.isSafeInteger(health.computedAt)) ||
      ![health.universe.discovered, health.universe.loaded, health.universe.failed]
        .every(count => Number.isSafeInteger(count) && count >= 0)) {
    throw new ApiError('Incomplete backend health response', 'INVALID_RESPONSE')
  }
}

export class LiveRotationRepository implements RotationRepository {
  private readonly baseUrl: string
  private readonly timeoutMs: number
  private lastSuccessAt = 0
  private lastLatencyMs = 0
  private healthAttempt = 0
  private feedStatus: FeedStatus | null = null
  private readonly feedListeners = new Set<(status: FeedStatus) => void>()

  constructor(options: { baseUrl?: string; timeoutMs?: number } = {}) {
    this.baseUrl = (options.baseUrl ?? '/api').replace(/\/$/, '')
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const started = performance.now()
    // One deadline covers the headers and the body: a response that stalls
    // half-way is as dead as one that never starts.
    const controller = new AbortController()
    const deadline = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
      })
      if (!response.ok) {
        let body: ApiErrorBody = {}
        try { body = await response.json() as ApiErrorBody } catch { /* non-JSON backend error */ }
        throw new ApiError(
          body.error?.message ?? `API request failed (${response.status})`,
          body.error?.code ?? `HTTP_${response.status}`,
          response.status,
        )
      }
      const payload = response.status === 204 ? undefined as T : await response.json() as T
      if (path === '/health') validateHealth(payload as HealthStatus)
      this.lastLatencyMs = performance.now() - started
      this.lastSuccessAt = Date.now()
      return payload
    } catch (error) {
      if (error instanceof ApiError) throw error
      if (controller.signal.aborted) {
        throw new ApiError(`No response from the backend within ${this.timeoutMs / 1000}s (${path.split('?')[0]})`, 'TIMEOUT')
      }
      if (error instanceof SyntaxError) throw new ApiError(`Backend sent an unreadable response (${path.split('?')[0]})`, 'INVALID_RESPONSE')
      throw new ApiError(`Backend unreachable: ${error instanceof Error ? error.message : String(error)}`, 'NETWORK')
    } finally {
      clearTimeout(deadline)
    }
  }

  private publishFeed(status: FeedStatus) {
    this.feedStatus = status
    this.feedListeners.forEach((listener) => listener(status))
  }

  async getHealth(): Promise<HealthStatus> {
    try {
      const health = await this.request<HealthStatus>('/health')
      this.healthAttempt = 0
      this.publishFeed({
        state: 'CONNECTED',
        latencyMs: Math.round(this.lastLatencyMs),
        lastMessageAt: this.lastSuccessAt,
      })
      return health
    } catch (error) {
      this.healthAttempt += 1
      const ageMs = this.lastSuccessAt ? Date.now() - this.lastSuccessAt : Number.POSITIVE_INFINITY
      this.publishFeed(this.lastSuccessAt && ageMs <= 90_000
        ? { state: 'STALE', lastMessageAt: this.lastSuccessAt, ageMs }
        : {
            state: 'DISCONNECTED',
            lastMessageAt: this.lastSuccessAt,
            code: 0,
            retryIn: 30,
            attempt: this.healthAttempt,
            maxAttempts: 10,
          })
      throw error
    }
  }

  async getActiveEvent() {
    const snapshot = await this.request<Snapshot<MarketEvent | null> & { computedAt?: number }>('/events/active')
    return { ...snapshot, computedAt: snapshot.computedAt ?? Date.now() }
  }
  getEvent(id: string) { return this.request<Snapshot<MarketEvent>>(`/events/${encodeURIComponent(id)}`) }
  getFibEvent(id: string) {
    return this.request<Snapshot<import('../../server/domain/fibReplay').FibEvent>>(`/events/${encodeURIComponent(id)}/fib`)
  }
  listEvents(limit = 20) { return this.request<Snapshot<MarketEvent[]>>(`/events?limit=${encodeURIComponent(limit)}`) }
  getOverview(eventId: string) { return this.request<Snapshot<OverviewSnapshot>>(`/events/${encodeURIComponent(eventId)}/overview?view=2`) }
  queryRotation(query: RotationQuery) {
    return this.request<Snapshot<RotationPage>>(`/events/${encodeURIComponent(query.eventId)}/rotation?view=2`, { method: 'POST', body: JSON.stringify(query) })
  }
  getSymbolDetail(eventId: string, symbol: string) {
    return this.request<Snapshot<SymbolDetail>>(`/events/${encodeURIComponent(eventId)}/symbols/${encodeURIComponent(symbol)}`)
  }
  getMarketMap(eventId: string, sector: Sector | 'All' = 'All', minLiquidityUsd = 0) {
    const query = new URLSearchParams({ sector, view: '2' })
    if (minLiquidityUsd) query.set('minLiquidityUsd', String(minLiquidityUsd))
    return this.request<Snapshot<{ points: MarketMapPoint[]; quadrants: QuadrantAggregate[] }>>(`/events/${encodeURIComponent(eventId)}/map?${query}`)
  }
  getWatchlist() { return this.request<Snapshot<string[]>>('/watchlist') }
  async setWatchlist(symbols: string[]) { await this.request<void>('/watchlist', { method: 'PUT', body: JSON.stringify(symbols) }) }
  addToWatchlist(symbol: string) { return this.request<Snapshot<string[]>>(`/watchlist/${encodeURIComponent(symbol)}`, { method: 'PUT' }) }
  removeFromWatchlist(symbol: string) { return this.request<Snapshot<string[]>>(`/watchlist/${encodeURIComponent(symbol)}`, { method: 'DELETE' }) }
  queryArbitrage(kind: ArbitrageKind, eventId?: string) {
    const suffix = eventId ? `?eventId=${encodeURIComponent(eventId)}` : ''
    return this.request<Snapshot<ArbitrageOpportunity[]>>(`/arbitrage/${encodeURIComponent(kind)}${suffix}`)
  }

  getMarketStatus() { return this.request<TerminalSnapshot<AlwaysOnMarketStatus>>('/market/status') }
  getMarketBreadth() { return this.request<TerminalSnapshot<MarketBreadthSnapshot>>('/market/breadth') }
  getMarketSymbols(search = '') {
    return this.request<TerminalSnapshot<{ rows: AlwaysOnSymbol[]; matched: number; offset: number; limit: number }>>(`/market/symbols?search=${encodeURIComponent(search)}&limit=1000`)
  }
  getMarketSymbol(symbol: string) { return this.request<TerminalSnapshot<AlwaysOnSymbol>>(`/market/symbols/${encodeURIComponent(symbol)}`) }
  getMarketStress() { return this.request<TerminalSnapshot<MarketStressSnapshot>>('/market/stress') }
  getEventStructure(eventId: string) {
    return this.request<Snapshot<ArchivedStructure | null>>(`/events/${encodeURIComponent(eventId)}/structure`)
  }
  getMarketStructure() { return this.request<TerminalSnapshot<StructureMarket>>('/market-structure') }
  getMarketStructureSymbol(symbol: string) { return this.request<TerminalSnapshot<StructureDetail>>(`/market-structure/${encodeURIComponent(symbol)}`) }
  async getRelativeValue() {
    const data = await this.request<RelativeValueSnapshot>('/relative-value')
    return { data, computedAt: data.computedAt, stale: data.stale }
  }
  async getRelativeValueAsset(asset: string) {
    const data = await this.request<RelativeValueSnapshot>(`/relative-value/${encodeURIComponent(asset)}`)
    return { data, computedAt: data.computedAt, stale: data.stale }
  }
  async getOpportunityStatus() {
    const data = await this.request<OpportunityStatus>('/opportunities/status')
    return { data, computedAt: data.computedAt ?? Date.now(), stale: data.stale }
  }
  getOpportunities(kind: OpportunityKind) { return this.request<TerminalSnapshot<Opportunity[]>>(`/arbitrage/${encodeURIComponent(kind)}`) }
  getAlertRules() { return this.request<TerminalSnapshot<AlertRule[]>>('/alerts/rules') }
  createAlertRule(rule: Omit<AlertRule, 'id' | 'createdAt' | 'updatedAt'>) {
    return this.request<TerminalSnapshot<AlertRule>>('/alerts/rules', { method: 'POST', body: JSON.stringify(rule) })
  }
  updateAlertRule(id: string, patch: Partial<AlertRule>) {
    return this.request<TerminalSnapshot<AlertRule>>(`/alerts/rules/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(patch) })
  }
  deleteAlertRule(id: string) { return this.request<void>(`/alerts/rules/${encodeURIComponent(id)}`, { method: 'DELETE' }) }
  getAlertEvents(status?: AlertEvent['status']) {
    const query = status ? `?status=${encodeURIComponent(status)}&limit=1000` : '?limit=1000'
    return this.request<TerminalSnapshot<AlertEvent[]>>(`/alerts/events${query}`)
  }
  acknowledgeAlert(id: string) { return this.request<TerminalSnapshot<AlertEvent>>(`/alerts/events/${encodeURIComponent(id)}/acknowledge`, { method: 'POST' }) }
  getL3Book(symbol?: string) {
    return this.request<TerminalSnapshot<L3Snapshot>>('/venues/l3' + (symbol ? '?symbol=' + encodeURIComponent(symbol) : ''))
  }
  getBookHistory(level: BookLevel) {
    return this.request<TerminalSnapshot<BookHistory>>(level === 'L3' ? '/venues/l3/history' : '/venues/history')
  }
  getReplay(instrument: string, cursor: ReplayCursor, level: BookLevel = 'L2') {
    const path = level === 'L3' ? '/venues/l3/replay?' : '/venues/replay?'
    const query = new URLSearchParams({ instrument })
    for (const [key, value] of Object.entries(cursor)) query.set(key, String(value))
    return this.request<TerminalSnapshot<{ instrument: string; frames: RecordedFrame[] }>>(path + query)
  }
  getVenueBook(instrument?: string) {
    return this.request<TerminalSnapshot<VenueBook>>('/venues/depth' + (instrument ? '?instrument=' + encodeURIComponent(instrument) : ''))
  }
  getVenueStatus() { return this.request<TerminalSnapshot<VenueStatus[]>>('/venues/status') }
  async getDataQuality() {
    const data = await this.request<DataQualitySnapshot>('/data-quality')
    return { data, computedAt: data.computedAt, stale: data.status === 'UNAVAILABLE' }
  }
  async getOperations() {
    const data = await this.request<OperationsSnapshot>('/system/operations')
    return { data, computedAt: data.computedAt, stale: false }
  }

  subscribeFeedStatus(cb: (status: FeedStatus) => void): () => void {
    this.feedListeners.add(cb)
    if (this.feedStatus) cb(this.feedStatus)
    return () => this.feedListeners.delete(cb)
  }

  subscribeRotation(_eventId: string, _cb: (rows: RecoveryAsset[]) => void): () => void {
    return () => undefined
  }
}
