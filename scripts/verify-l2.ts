import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { setTimeout as pause } from 'node:timers/promises'
import Fastify from 'fastify'
import { registerBookRoutes } from '../server/api/bookRoutes.ts'
import { DepthArchive } from '../server/storage/depthArchive.ts'
import { registerRoutes } from '../server/api/routes.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'
import { OpportunityService } from '../server/services/opportunityService.ts'
import { MultiVenueFeedManager } from '../server/venues/feedManager.ts'
import { VenueDepthStream } from '../server/venues/l2Stream.ts'
import { venueStreamProtocols } from '../server/venues/streamProtocols.ts'
import type { WebSocketLike, WebSocketEventLike } from '../server/venues/streamTypes.ts'
import { supported, unsupported, type NormalizedInstrument, type VenueAdapter, type NormalizedDepth } from '../server/venues/types.ts'
import type { VenueId } from '../server/storage/types.ts'

class Socket implements WebSocketLike {
  readyState = 0
  sent: string[] = []
  listeners = new Map<string, (e: WebSocketEventLike) => void>()
  addEventListener(type: string, fn: (e: WebSocketEventLike) => void) { this.listeners.set(type, fn) }
  send(text: string) { this.sent.push(text) }
  close() { this.readyState = 3; this.listeners.get('close')?.({}) }
  open() { this.readyState = 1; this.listeners.get('open')?.({}) }
  push(value: unknown) { this.listeners.get('message')?.({ data: JSON.stringify(value) }) }
}

let now = Date.now()
const symbols = { BINANCE: 'BTCUSDT', OKX: 'BTC-USDT-SWAP', BYBIT: 'BTCUSDT', HYPERLIQUID: 'BTC' }
function fixture(venue: VenueId, snapshotOnly = false) {
  const venueSymbol = symbols[venue]
  const instrument: NormalizedInstrument = {
    venue, venueSymbol, id: venue + ':PERPETUAL:' + venueSymbol, base: 'BTC', quote: 'USDT', settle: 'USDT',
    canonicalId: 'BTC:USDT:USDT:PERPETUAL:NONE', contractType: 'LINEAR', marketType: 'PERPETUAL',
    contractMultiplier: 1, contractMultiplierUnit: 'BASE', quantityUnit: venue === 'OKX' ? 'CONTRACTS' : 'BASE',
    tickSize: 0.01, quantityStep: 0.1, fundingIntervalHours: 8, expiryAt: null, status: 'TRADING', indexSymbol: null,
    metadata: {}, observedAt: now,
  }
  const empty = async () => unsupported<never>('TICKER', 'offline')
  const adapter: VenueAdapter = {
    venue, capabilities: {} as VenueAdapter['capabilities'], getInstruments: async () => supported('INSTRUMENTS', [instrument], 'test', now),
    getTicker: empty, getFunding: empty, getMarkPrice: empty, getIndexPrice: empty, getOpenInterest: empty,
    health: empty, getTopOfBook: empty, getDepth: empty,
  }
  const sockets: Socket[] = []
  const factory = () => { const socket = new Socket(); sockets.push(socket); return socket }
  const config = { heartbeatMs: 0, reconnectBaseMs: 1, reconnectMaxMs: 1 }
  const tape: (string | null)[] = []
  const stream = new VenueDepthStream({ record: (_, __, depth) => tape.push(depth?.sequence ?? null), adapter, instruments: [instrument], protocol: venueStreamProtocols().find(p => p.venue === venue)!,
    now: () => now, limit: 20, staleMs: 5000, config, snapshotOnly, factory })
  return { adapter, instrument, stream, sockets, tape, view: () => stream.get(venueSymbol, now)! }
}
const binance = (first: number, u: number, pu: number) =>
  ({ e: 'depthUpdate', s: symbols.BINANCE, E: now, U: first, u, pu, b: [['100', '0'], ['99', '7']], a: [] })
const okx = (prevSeqId: number, seqId: number, bids: string[][], asks: string[][]) =>
  ({ arg: { channel: 'books', instId: symbols.OKX }, action: prevSeqId === -1 ? 'snapshot' : 'update',
    data: [{ prevSeqId, seqId, bids, asks, ts: String(now), checksum: 0 }] })
const bybit = (u: number, ts = now, type = 'delta') =>
  ({ topic: 'orderbook.50.BTCUSDT', type, ts, data: { s: symbols.BYBIT, u, seq: 20 + u, b: [['100', String(u)]], a: [['101', '9']] } })

{
  const { stream, view, adapter, instrument, sockets, tape } = fixture('BINANCE')
  const seed: NormalizedDepth = { venue: 'BINANCE', instrumentId: instrument.id, venueSymbol: instrument.venueSymbol,
    sequence: '10', knownAt: now, bids: [{ price: 100, quantity: 1, quantityUnit: 'BASE' }],
    asks: [{ price: 101, quantity: 1, quantityUnit: 'BASE' }] }
  const waiting: Array<() => void> = []
  adapter.getDepth = (_, limit) => new Promise(resolve => {
    assert.equal(limit, 1000)
    waiting.push(() => resolve(supported('DEPTH', seed, 'test', now)))
  })
  stream.start()
  try {
    const first = sockets[0]
    first.open()
    assert.match(first.sent[0], /btcusdt@depth/)
    first.push(binance(4, 7, 3))
    first.push(binance(8, 12, 7))
    first.push(binance(13, 15, 12))
    assert.equal(view().depth, null)
    waiting.shift()!()
    await pause(0)
    assert.equal(view().depth?.sequence, '15')
    assert.equal(view().depth?.bids[0].price, 99)
    first.push(binance(16, 20, 14))
    assert.equal(view().depth, null)
    await pause(10)
    sockets[1].open()
    sockets[1].push(binance(9, 12, 8))
    sockets[1].close()
    await pause(10)
    sockets[2].open()
    sockets[2].push(binance(9, 13, 8))
    first.push(binance(19, 22, 18))
    waiting.shift()!()
    await pause(0)
    assert.equal(view().depth, null, 'late REST seed from old connection')
    waiting.shift()!()
    await pause(0)
    assert.equal(view().depth?.sequence, '13')
    now += 5001
    assert.equal(view().status.state, 'STALE')
    assert.deepEqual(tape, ['12', '15', null, '13', null], 'unbridged, late and stale revisions are excluded')
    assert.equal(view().depth, null)
  } finally { stream.stop() }
}
{
  const { stream, sockets, view } = fixture('OKX')
  stream.start()
  try {
    const ws = sockets[0]
    ws.open()
    ws.push(okx(-1, 10, [['100', '2']], [['101', '3']]))
    ws.push(okx(10, 10, [], []))
    ws.push(okx(10, 3, [['99', '4']], []))
    assert.equal(view().depth?.sequence, '3')
    assert.equal(view().depth?.bids[1].quantityUnit, 'CONTRACTS')
    ws.push(okx(2, 4, [], []))
    assert.equal(view().depth, null)
  } finally { stream.stop() }
}
{
  const { stream, sockets, view } = fixture('BYBIT')
  stream.start()
  try {
    const ws = sockets[0]
    ws.open()
    // Every frame leads the local clock. Only the latest elapsed revision may be visible.
    ws.push(bybit(10, now + 300, 'snapshot'))
    for (let i = 1; i <= 50; i++) {
      now += 20
      ws.push(bybit(10 + i, now + 300))
      assert.equal(view().depth?.sequence, i < 15 ? undefined : String(10 + i - 15))
    }
    now += 301
    assert.equal(view().depth?.sequence, '60')
    ws.push(bybit(1))
    assert.equal(view().depth?.bids[0].quantity, 1)
    ws.push(bybit(3))
    assert.equal(view().depth, null)
  } finally { stream.stop() }
}
{
  const { stream, sockets, view } = fixture('HYPERLIQUID')
  stream.start()
  try {
    const ws = sockets[0]
    ws.open()
    const entry = (p: number) => ({ px: String(p), sz: '2', n: 1 })
    ws.push({ channel: 'l2', data: { s: { coin: 'BTC', time: now, levels: [[entry(100), entry(99), entry(98)], [entry(101)]] } } })
    const edit = { c: 'BTC', t: ++now, l: [[{ p: '99', s: '7' }], []], r: [[0, 2], []] }
    ws.push({ channel: 'l2', data: { c: deflateRawSync(JSON.stringify(edit)).toString('base64') } })
    assert.deepEqual(view().depth?.bids, [{ price: 99, quantity: 7, quantityUnit: 'BASE' }])
    ws.push({ channel: 'l2', data: { u: { ...edit, t: ++now, r: [[1], []] } } })
    assert.equal(view().depth, null)
  } finally { stream.stop() }
}

{
  // A price below the original Binance snapshot boundary must never replace
  // missing levels inside the 20-level published window.
  const { stream, sockets, view, adapter, instrument } = fixture('BINANCE')
  adapter.getDepth = async () => supported('DEPTH', {
    venue: 'BINANCE', venueSymbol: instrument.venueSymbol, instrumentId: instrument.id, knownAt: now, sequence: '10',
    bids: Array.from({ length: 1000 }, (_, i) => ({ price: 2000 - i, quantity: 1, quantityUnit: 'BASE' as const })),
    asks: [{ price: 2001, quantity: 1, quantityUnit: 'BASE' as const }],
  } satisfies NormalizedDepth, 'offline', now)
  stream.start()
  try {
    sockets[0].open()
    sockets[0].push({ ...binance(9, 11, 8), b: [] })
    await pause(0)
    assert.equal(view().depth?.bids.length, 20)
    const removed = Array.from({ length: 981 }, (_, i) => [String(2000 - i), '0'])
    sockets[0].push({ ...binance(12, 13, 11), b: [...removed, ['50', '4']] })
    assert.equal(view().depth, null)
    assert.match(view().status.error!, /coverage/)
  } finally { stream.stop() }
}
{
  const { stream, sockets, view, adapter } = fixture('BINANCE')
  adapter.getDepth = () => new Promise(() => undefined)
  stream.start()
  try {
    sockets[0].open()
    for (let i = 0; i <= 256; i++) sockets[0].push(binance(i, i + 1, i))
    assert.equal(view().depth, null)
    assert.match(view().status.error!, /overflow/)
  } finally { stream.stop() }
}
{
  const { stream, sockets, view } = fixture('HYPERLIQUID', true)
  stream.start()
  try {
    sockets[0].open()
    assert.match(sockets[0].sent[0], /l2Book/)
    sockets[0].push({ channel: 'l2Book', data: { coin: 'BTC', time: now,
      levels: [[{ px: '100', sz: '2' }], [{ px: '101', sz: '3' }]] } })
    assert.equal(view().status.source, 'WS_SNAPSHOT')
    assert.equal(view().depth?.asks[0].quantity, 3)
    sockets[0].push({ channel: 'l2Book', data: { coin: 'BTC', time: ++now, levels: [[], [{}]] } })
    assert.equal(view().depth, null)
  } finally { stream.stop() }
}

const sockets: Socket[] = []
const venues = ['OKX', 'BYBIT'] as const
const archive = new DepthArchive(':memory:')
const manager = new MultiVenueFeedManager(venues.map(venue => fixture(venue).adapter), null, { record: archive.record },
  () => { const socket = new Socket(); sockets.push(socket); return socket }, venueStreamProtocols(), () => now)
const app = Fastify()
try {
  await manager.start()
  registerBookRoutes(app, archive, [])
  await registerRoutes(app, {} as SnapshotService, null, manager)
  sockets.forEach(socket => socket.open())
  const pick = (text: string) => sockets.find(socket => socket.sent[0]?.includes(text))!
  pick('tickers.').push({ topic: 'tickers.BTCUSDT', ts: now, data: { bid1Price: '100', ask1Price: '101' } })
  pick('"tickers"').push({ arg: { channel: 'tickers', instId: symbols.OKX }, data: [{ bidPx: '105', askPx: '106', ts: String(now) }] })
  pick('orderbook.').push(bybit(8, now, 'snapshot'))
  pick('books').push(okx(-1, 10, [['105', '100']], [['106', '100']]))
  const service = new OpportunityService(manager)
  const scan = () => service.rebuild().crossExchange[0]
  assert(!scan().riskFlags.includes('DEPTH_UNAVAILABLE'))
  const url = '/api/venues/depth?instrument=' + encodeURIComponent('OKX:PERPETUAL:' + symbols.OKX)
  const query = async () => (await app.inject({ method: 'GET', url })).json().data
  assert.equal((await query()).depth.bids[0].price, 105)
  pick('books').push(okx(10, 15, [['105', '0'], ['104', '10']], []))
  assert.equal((await query()).depth.bids[0].price, 104)
  assert.equal(manager.snapshot().feeds.find(feed => feed.instrument.venue === 'OKX')?.topOfBook?.bid, 104)
  pick('books').push(okx(15, 17, [['107', '3']], []))
  assert.equal((await query()).depth, null)
  assert(scan().riskFlags.includes('DEPTH_UNAVAILABLE'))
  assert.equal(scan().classification, 'THEORETICAL')
  assert.equal((await app.inject('/api/venues/depth?instrument=missing')).statusCode, 404)
  assert(manager.snapshot().feeds.find(feed => feed.instrument.venue === 'BYBIT')?.depth)
  archive.flush()
  const history = (await app.inject('/api/venues/history')).json().data
  assert.equal(history.instruments.length, 2)
  const rows = (await app.inject(url.replace('/depth?', '/replay?'))).json().data.frames
  assert.deepEqual(rows.map((row: { depth: NormalizedDepth | null }) => row.depth?.bids[0].price ?? null), [105, 104, null])
  assert.equal((await app.inject('/api/venues/l3')).json().data.book, null)
  assert.equal((await query()).depth, null, 'replay cannot republish old prices')
} finally { manager.stop(); archive.close(); await app.close() }
console.log('L2 sequencing, late seeds, restart, time skew, compressed diffs, API and scanner isolation passed')
