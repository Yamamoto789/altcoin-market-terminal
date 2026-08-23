import type {
  ArbitrageKind, ArbitrageOpportunity, FeedStatus, MarketEvent, MarketMapPoint,
  OverviewSnapshot, QuadrantAggregate, RecoveryAsset, RotationPage, RotationQuery,
  RotationRepository, Sector, Snapshot, SymbolDetail,
} from '@contracts/types'

interface ApiErrorBody { error?: { code?: string; message?: string } }

export class LiveRotationRepository implements RotationRepository {
  private readonly baseUrl: string
  private lastSuccessAt = 0
  private lastLatencyMs = 0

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

  getActiveEvent() { return this.request<Snapshot<MarketEvent | null>>('/events/active') }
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
    let stopped = false
    let attempt = 0
    const check = async () => {
      try {
        await this.request('/health')
        attempt = 0
        if (!stopped) cb({ state: 'CONNECTED', latencyMs: Math.round(this.lastLatencyMs), lastMessageAt: this.lastSuccessAt })
      } catch {
        attempt += 1
        const ageMs = this.lastSuccessAt ? Date.now() - this.lastSuccessAt : Number.POSITIVE_INFINITY
        if (!stopped) cb(this.lastSuccessAt && ageMs <= 90_000
          ? { state: 'STALE', lastMessageAt: this.lastSuccessAt, ageMs }
          : { state: 'DISCONNECTED', lastMessageAt: this.lastSuccessAt, code: 0, retryIn: 30, attempt, maxAttempts: 10 })
      }
    }
    void check()
    const timer = window.setInterval(() => void check(), 30_000)
    return () => { stopped = true; window.clearInterval(timer) }
  }

  subscribeRotation(_eventId: string, _cb: (rows: RecoveryAsset[]) => void): () => void {
    return () => undefined
  }
}
