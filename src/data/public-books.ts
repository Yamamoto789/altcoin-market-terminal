import { BinanceVenueAdapter } from '../../server/venues/binanceAdapter.ts'
import { FetchJsonTransport } from '../../server/venues/http.ts'
import { VenueDepthStream } from '../../server/venues/l2Stream.ts'
import { RawOrderStream } from '../../server/venues/l3Stream.ts'
import { externalOrderSources } from '../../server/venues/orderSources.ts'
import { venueStreamProtocols } from '../../server/venues/streamProtocols.ts'
import { browserWebSocketFactory } from '../../server/venues/streamTypes.ts'
import { canonicalId, instrumentId, type NormalizedInstrument } from '../../server/venues/types.ts'
import { BrowserHistory } from './book-archive'
import type { BookLevel, L3Snapshot, ReplayCursor, VenueBook, VenueId } from './terminal-types'

const protocols = venueStreamProtocols()
function instrument(venue: VenueId, base: string): NormalizedInstrument {
  const symbol = venue === 'HYPERLIQUID' ? base : venue === 'OKX' ? base + '-USDT-SWAP' : base + 'USDT'
  const quote = venue === 'HYPERLIQUID' ? 'USDC' : 'USDT'
  return { venue, venueSymbol: symbol, base, quote, settle: quote,
    id: instrumentId(venue, symbol, 'PERPETUAL'), canonicalId: canonicalId(base, quote, quote, 'PERPETUAL', null),
    marketType: 'PERPETUAL', contractType: 'LINEAR', quantityUnit: venue === 'OKX' ? 'CONTRACTS' : 'BASE',
    contractMultiplier: null, contractMultiplierUnit: null, tickSize: null, quantityStep: null,
    fundingIntervalHours: null, expiryAt: null, status: 'UNKNOWN', indexSymbol: null, observedAt: 0, metadata: {} }
}
const markets = protocols.flatMap(p => ['BTC', 'ETH', 'SOL'].map(base => instrument(p.venue, base)))
const instruments = markets.map(m => ({ id: m.id, venue: m.venue, symbol: m.venueSymbol,
  unit: m.quantityUnit === 'BASE' ? m.base : m.quantityUnit }))
const binance = new BinanceVenueAdapter(new FetchJsonTransport({ timeoutMs: 8000, retryLimit: 0 }, { fetch: fetch.bind(globalThis) }))
const history = new BrowserHistory()
const pairs = ['tBTCF0:USTF0', 'tBTCUSD', 'tETHF0:USTF0', 'tETHUSD']
const placeholders = externalOrderSources({}).map(s => ({ symbol: s.id, venue: s.venue,
  market: s.market, source: s.source, state: 'DISCONNECTED', error: s.unavailable }))
const symbols = pairs.concat(placeholders.map(s => s.symbol))
const wrap = <T,>(data: T) => ({ data, computedAt: Date.now(), stale: false })
let selected = markets[0]
let symbol = pairs[0]
let l2: VenueDepthStream | undefined
let l3: RawOrderStream | undefined
let active = false
let recording = true

function startDepth() {
  l2?.stop()
  const { venue } = selected
  l2 = new VenueDepthStream({
    adapter: { venue, getDepth: binance.getDepth.bind(binance) },
    protocol: protocols.find(p => p.venue === venue)!, instruments: [selected],
    factory: browserWebSocketFactory, now: Date.now, limit: 20, staleMs: 10_000,
    snapshotOnly: true, config: { reconnectBaseMs: 2000 },
    record: recording ? history.L2.recordDepth : undefined,
  })
  l2.start()
}
function startOrders() {
  l3?.stop()
  l3 = pairs.includes(symbol)
    ? new RawOrderStream(symbol, browserWebSocketFactory, Date.now, recording ? history.L3.recordOrder : undefined)
    : undefined
  l3?.start()
}

let generation = 0
export function openBooks() {
  const token = ++generation
  const resume = async () => {
    await history.open()
    if (token !== generation || active || document.hidden) return
    active = true
    startDepth()
    startOrders()
  }
  const stop = () => {
    active = false
    l2?.stop()
    l3?.stop()
    history.flush()
  }
  const visibility = () => { if (document.hidden) stop(); else void resume() }
  const timer = setInterval(() => history.flush(), 1000)
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', stop)
  window.addEventListener('pageshow', visibility)
  void resume()
  return () => {
    generation++
    clearInterval(timer)
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', stop)
    window.removeEventListener('pageshow', visibility)
    stop()
  }
}

export function captureStatus() { return { recording, persistent: history.persistent, active } }
export function toggleCapture() {
  recording = !recording
  // Restart from a certified snapshot on resume. Stop commits a gap while
  // the previous recorder is still attached.
  if (active) { startDepth(); startOrders() }
  return captureStatus()
}

export const bookMethods = {
  async getVenueBook(id = '') {
    await history.open()
    if (id && id !== selected.id) {
      const target = markets.find(m => m.id === id)
      if (!target) throw Error('Unknown L2 market')
      selected = target
      if (active) startDepth()
    }
    const result = l2?.get(selected.venueSymbol, Date.now())
    return wrap<VenueBook>({ instruments, selected: selected.id, depth: result?.depth ?? null, l2: result?.status ?? null })
  },
  async getL3Book(id = '') {
    await history.open()
    if (id && id !== symbol) {
      if (!symbols.includes(id)) throw Error('Unknown L3 market')
      symbol = id
      if (active) startOrders()
    }
    const off = { state: 'DISCONNECTED', sequence: null, updatedAt: null, expiresAt: 0,
      checks: 0, resets: 0, error: null, orders: null, engine: '—' }
    const sources = pairs.map(s => s === l3?.symbol ? l3.status() :
      { ...off, symbol: s, venue: 'BITFINEX', market: s, source: 'R0' as const })
    const all = [...sources, ...placeholders]
    const current = all.find(s => s.symbol === symbol)!
    return wrap<L3Snapshot>({ symbols, sources: all, book: l3?.snapshot() ?? { ...off, ...current } })
  },
  async getBookHistory(level: BookLevel) {
    await history.open()
    return wrap({ instruments: history[level].ranges(), maxMiB: 8, state: active && recording ? 'RECORDING' : 'PAUSED' })
  },
  async getReplay(id: string, cursor: ReplayCursor, level: BookLevel = 'L2') {
    await history.open()
    return wrap({ instrument: id, frames: history[level].page(id, cursor) })
  },
}
