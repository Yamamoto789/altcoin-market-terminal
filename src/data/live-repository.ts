import type {
  ArbitrageKind, ArbitrageOpportunity, FeedStatus, HealthStatus, MarketEvent, MarketMapPoint,
  OverviewSnapshot, QuadrantAggregate, RecoveryAsset, RotationPage, RotationQuery,
  RotationRepository, Sector, Snapshot, SymbolDetail,
} from '@contracts/types'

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

  subscribeFeedStatus(cb: (status: FeedStatus) => void): () => void {
    this.feedListeners.add(cb)
    cb(this.feedStatus)
    return () => this.feedListeners.delete(cb)
  }

  subscribeRotation(_eventId: string, _cb: (rows: RecoveryAsset[]) => void): () => void {
    return () => undefined
  }
}
