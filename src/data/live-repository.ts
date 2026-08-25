import type {
  ArbitrageKind, ArbitrageOpportunity, FeedStatus, HealthStatus, MarketEvent, MarketMapPoint,
  OverviewSnapshot, QuadrantAggregate, RecoveryAsset, RotationPage, RotationQuery,
  RotationRepository, Sector, Snapshot, SymbolDetail,
} from '@contracts/types'
import type {
  AlertEvent, AlertRule, AlwaysOnMarketStatus, AlwaysOnSymbol, DataQualitySnapshot,
  MarketBreadthSnapshot, MarketStressSnapshot, OperationsSnapshot, Opportunity,
  OpportunityKind, OpportunityStatus, RelativeValueSnapshot, StructureDetail,
  StructureMarket, TerminalSnapshot, VenueStatus,
} from './terminal-types'

interface ApiErrorBody { error?: { code?: string; message?: string } }

export class LiveRotationRepository implements RotationRepository {
  private readonly baseUrl: string
  private lastSuccessAt = 0
  private lastLatencyMs = 0
  private healthAttempt = 0
  private feedStatus: FeedStatus = { state: 'CONNECTED', latencyMs: 0, lastMessageAt: 0 }
  private readonly feedListeners = new Set<(status: FeedStatus) => void>()

  constructor(options: { baseUrl?: string } = {}) {
    this.baseUrl = (options.baseUrl ?? '/api').replace(/\/$/, '')
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const started = performance.now()
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers },
    })
    if (!response.ok) {
      let body: ApiErrorBody = {}
      try { body = await response.json() as ApiErrorBody } catch { /* non-JSON backend error */ }
      throw new Error(body.error?.message ?? `API request failed (${response.status})`)
    }
    this.lastLatencyMs = performance.now() - started
    this.lastSuccessAt = Date.now()
    if (response.status === 204) return undefined as T
    return await response.json() as T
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
  listEvents(limit = 20) { return this.request<Snapshot<MarketEvent[]>>(`/events?limit=${encodeURIComponent(limit)}`) }
  getOverview(eventId: string) { return this.request<Snapshot<OverviewSnapshot>>(`/events/${encodeURIComponent(eventId)}/overview`) }
  queryRotation(query: RotationQuery) {
    return this.request<Snapshot<RotationPage>>(`/events/${encodeURIComponent(query.eventId)}/rotation`, { method: 'POST', body: JSON.stringify(query) })
  }
  getSymbolDetail(eventId: string, symbol: string) {
    return this.request<Snapshot<SymbolDetail>>(`/events/${encodeURIComponent(eventId)}/symbols/${encodeURIComponent(symbol)}`)
  }
  getMarketMap(eventId: string, sector: Sector | 'All' = 'All') {
    return this.request<Snapshot<{ points: MarketMapPoint[]; quadrants: QuadrantAggregate[] }>>(`/events/${encodeURIComponent(eventId)}/map?sector=${encodeURIComponent(sector)}`)
  }
  getWatchlist() { return this.request<Snapshot<string[]>>('/watchlist') }
  async setWatchlist(symbols: string[]) { await this.request<void>('/watchlist', { method: 'PUT', body: JSON.stringify(symbols) }) }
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
  getVenueStatus() { return this.request<TerminalSnapshot<VenueStatus[]>>('/venues/status') }
  async getDataQuality() {
    const data = await this.request<DataQualitySnapshot>('/data-quality')
    return { data, computedAt: data.computedAt, stale: data.status === 'UNAVAILABLE' }
  }
  async getOperations() {
    const data = await this.request<OperationsSnapshot>('/system/operations')
    return { data, computedAt: data.computedAt, stale: false }
  }
  listEventArchive(limit = 100) { return this.listEvents(limit) }

  subscribeFeedStatus(cb: (status: FeedStatus) => void): () => void {
    this.feedListeners.add(cb)
    cb(this.feedStatus)
    return () => this.feedListeners.delete(cb)
  }

  subscribeRotation(_eventId: string, _cb: (rows: RecoveryAsset[]) => void): () => void {
    return () => undefined
  }
}
