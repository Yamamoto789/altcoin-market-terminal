import { buildFibEvent } from '../../server/domain/fibReplay.ts'
import type { FeedStatus, RotationQuery, Sector, Snapshot, SymbolDetail } from '@contracts/types'
import type { BinanceTicker, MarketCandle, RawKline } from '../../server/binance/types.ts'
import { resolveModelConfig } from '../../server/config/modelSettings.ts'
import { computeSnapshot } from '../../server/domain/computeSnapshot.ts'
import { eventId } from '../../server/domain/analysis.ts'
import { buildMarketMap, filterRotation } from '../../server/domain/aggregates.ts'
import { validateCandles } from '../../server/domain/validation.ts'
import { wasmMath } from '../../server/compute/wasm.ts'
import { PublicFeed } from './public-feed'
import type { TerminalRepository } from './repository'

// Inline the local build so the standalone demo needs no extra origin,
// MIME configuration or request. A source-only build keeps the TS engine.
const modules = import.meta.glob<string>('../../server/compute/*_browser.wasm', { eager: true, query: '?url&inline', import: 'default' })
const url = modules['../../server/compute/market_browser.wasm']
async function loadMath() {
  if (!url || typeof WebAssembly === 'undefined') return
  try {
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0))
    return wasmMath(await WebAssembly.compile(bytes))
  } catch (error) {
    console.warn('Market Wasm unavailable, using TypeScript', error)
  }
}
const math = await loadMath()
document.documentElement.dataset.computeEngine = math ? 'rust-wasm' : 'ts'
const config = resolveModelConfig({})
const step = config.intervalMs
const feed = new PublicFeed()
type State = ReturnType<typeof computeSnapshot>
type Universe = Awaited<ReturnType<typeof feed.bootstrap>>
let universe: Universe | undefined
let state: State | undefined
let flight: Promise<State> | undefined
let bars = new Map<string, MarketCandle[]>()
let watchlist: string[] | undefined
let lastFailure = ''
let nextAttempt = 0
let latency = 0
const watchers = new Set<(s: FeedStatus) => void>()

async function history(symbol: string, end: number): Promise<MarketCandle[]> {
  const previous = bars.get(symbol)
  const delta = previous ? (end - previous.at(-1)!.closeTime) / step : Infinity
  const append = delta > 0 && delta < 99
  const limit = append ? delta : 499
  const rows = await feed.request<RawKline[]>(`/klines?symbol=${encodeURIComponent(symbol)}&interval=15m&endTime=${end}&limit=${limit}`)
  const series = rows.map(row => {
    if ([0,1,2,3,4,5,6,7,9].some(i => row[i] == null || String(row[i]).trim() === '')) throw new Error('Incomplete K-line')
    return {
      t: row[0], o: +row[1], h: +row[2], l: +row[3], c: +row[4], v: +row[5],
      closeTime: row[6], quoteVolume: +row[7], takerBuyBase: +row[9], takerBuyQuote: row[10] == null || String(row[10]).trim() === '' ? undefined : +row[10],
    }
  })
  const result = append ? previous!.concat(series).slice(-499) : series
  if (result.at(-1)?.closeTime !== end || validateCandles(result, step)) throw new Error('Missing or misaligned closed K-line')
  return result
}

async function refresh() {
  universe ??= await feed.bootstrap()
  const { ranking, benchmarks } = universe
  watchlist ??= ranking.slice(0, 5).map(r => r.symbol)
  const start = Date.now()
  const { serverTime } = await feed.request<{ serverTime: number }>('/time')
  latency = Date.now() - start
  if (!Number.isSafeInteger(serverTime) || Math.abs(serverTime - Date.now()) > 60_000) throw new Error('Check system time')
  const end = Math.floor((serverTime - 3000) / step) * step - 1
  const candles = new Map<string, MarketCandle[]>()
  const failures = new Map<string, string>()
  const queue = [...benchmarks, ...ranking]
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try { candles.set(item.symbol, await history(item.symbol, end)) }
      catch (error) { failures.set(item.symbol, String(error)) }
    }
  }))
  const tickers = new Map<string, BinanceTicker>()
  for (const q of feed.read().quotes.values()) {
    if (Date.now() - q.at > 60_000) continue
    tickers.set(q.symbol, { symbol: q.symbol, lastPrice: String(q.price), priceChangePercent: String(q.change), quoteVolume: String(q.volume) })
  }
  const result = computeSnapshot({ ranking, candles, failures, tickers }, config, undefined, math)
  if (result.kind === 'unavailable' || result.market.computedAt !== end) {
    throw new Error('Insufficient aligned Binance candles · ' + result.market.symbols.length + '/' + ranking.length)
  }
  bars = candles
  state = result
  lastFailure = ''
  watchers.forEach(fn => fn({ state: 'CONNECTED', lastMessageAt: Date.now(), latencyMs: latency }))
  return state
}

// Share every refresh across health checks, charts and tables. The ticker
// stream is deliberately independent of closed-bar calculations.
async function current() {
  if (Date.now() < nextAttempt) throw new Error(lastFailure)
  if (state && Date.now() < state.market.computedAt + step + 3500) return state
  flight ??= refresh().catch(error => {
    lastFailure = 'Binance USDT-M · ' + String(error)
    nextAttempt = Date.now() + 30_000
    watchers.forEach(fn => fn({ state: 'DISCONNECTED', lastMessageAt: state?.market.computedAt ?? 0,
      code: 0, retryIn: 30_000, attempt: 1, maxAttempts: Infinity }))
    throw new Error(lastFailure)
  }).finally(() => { flight = undefined })
  return flight
}

function wrap<T>(s: State, data: T): Snapshot<T> {
  const { computedAt, coverage } = s.market
  return { data, computedAt, coverage, stale: Date.now() - computedAt > 20 * 60_000 }
}
async function forEvent(id: string) {
  const s = await current()
  if (s.kind !== 'event' || s.event.id !== id) throw new Error('Event outside this session')
  return s
}

export const publicMarket = {
  tape: feed,
  hasDetail: (symbol: string) => state?.kind === 'event' && state.details.has(symbol),
  candles: (symbol: string) => bars.get(symbol),
  async getHealth() {
    const s = await current()
    const { computedAt, coverage } = s.market
    return {
      ok: true, ready: true, building: false, lastError: null, computedAt, modelReady: s.kind === 'event',
      universe: { discovered: coverage.requested, loaded: coverage.computed, failed: coverage.requested - coverage.computed, requests: feed.requests },
      noEventCandidate: s.kind === 'none' ? s.worst : null,
      pendingEventId: s.kind === 'pending' ? eventId(s.analysis.eventStart, false) : null,
    }
  },
  async getMarketStatus() { const s = await current(); return wrap(s, s.market.status) },
  async getMarketBreadth() { const s = await current(); return wrap(s, s.market.breadth) },
  async getMarketStress() { const s = await current(); return wrap(s, { ...s.market.stress, thresholds: { ...s.market.stress.thresholds } }) },
  async getMarketSymbols(search = '') {
    const s = await current()
    const rows = s.market.symbols.filter(r => r.symbol.includes(search.trim().toUpperCase()))
    return wrap(s, { rows, matched: rows.length, offset: 0, limit: rows.length })
  },
  async getMarketSymbol(symbol: string) {
    const s = await current()
    const row = s.market.symbols.find(r => r.symbol === symbol)
    if (!row) throw new Error('Symbol outside the current sample')
    return wrap(s, row)
  },
  async getActiveEvent() {
    const s = await current()
    return wrap(s, s.kind === 'event' && s.event.status === 'ACTIVE' ? s.event : null)
  },
  async getFibEvent(id: string) {
    const s = await forEvent(id)
    return wrap(s, buildFibEvent(s.event, s.analysis.assets, symbol => bars.get(symbol), config, s.market.computedAt))
  },
  async listEvents() {
    const s = await current()
    return wrap(s, s.kind === 'event' ? [s.event] : [])
  },
  async getOverview(id: string) {
    const s = await forEvent(id)
    return { ...wrap(s, s.overview), coverage: s.analysis.coverage }
  },
  async queryRotation(query: RotationQuery) {
    const s = await forEvent(query.eventId)
    return wrap(s, filterRotation(s.analysis.assets, query))
  },
  async getMarketMap(id: string, sector?: Sector | 'All', floor = 0) {
    const s = await forEvent(id)
    return wrap(s, buildMarketMap(s.analysis.assets.filter(a =>
      (!sector || sector === 'All' || a.sector === sector) && (a.quoteVolume24h ?? 0) >= floor)))
  },
  async getSymbolDetail(id: string, symbol: string) {
    const s = await forEvent(id)
    const detail = s.details.get(symbol)
    if (!detail) throw new Error('Symbol outside this event')
    return wrap(s, JSON.parse(detail) as SymbolDetail)
  },
  async getWatchlist() { const s = await current(); return wrap(s, [...(watchlist ?? [])]) },
  async setWatchlist(symbols: string[]) { watchlist = [...symbols] },
  async queryArbitrage(): Promise<never> { throw new Error('Requires the multi-venue API') },
  subscribeFeedStatus(fn: (s: FeedStatus) => void) {
    watchers.add(fn)
    if (state && !lastFailure) fn({ state: 'CONNECTED', latencyMs: latency, lastMessageAt: state.market.computedAt })
    return () => { watchers.delete(fn) }
  },
  subscribeRotation: () => () => {},
} satisfies TerminalRepository
