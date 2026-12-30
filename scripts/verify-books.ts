import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, gunzipSync } from 'node:zlib'
import Fastify from 'fastify'
import { registerBookRoutes } from '../server/api/bookRoutes.ts'
import { OrderArchive } from '../server/storage/orderArchive.ts'
import { DepthArchive } from '../server/storage/depthArchive.ts'
import { VenueDepthStream } from '../server/venues/l2Stream.ts'
import { RawOrderStream, l3Symbols } from '../server/venues/l3Stream.ts'
import { venueStreamProtocols } from '../server/venues/streamProtocols.ts'
import type { WebSocketEventLike } from '../server/venues/streamTypes.ts'
import type { NormalizedDepth, NormalizedInstrument, VenueAdapter } from '../server/venues/types.ts'

class Wire {
  readyState = 1
  sent: string[] = []
  listeners = new Map<string, (event: WebSocketEventLike) => void>()
  addEventListener(key: string, fn: (event: WebSocketEventLike) => void) { this.listeners.set(key, fn) }
  send(text: string) { this.sent.push(text) }
  close() { this.listeners.get('close')?.({}) }
  open() { this.listeners.get('open')?.({}) }
  push(data: unknown) { this.listeners.get('message')?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }) }
}
let now = 10000
const symbol = 'tBTCF0:USTF0'
assert.deepEqual(l3Symbols({ VENUE_L3_ENABLED: 'false' }), [])
assert.deepEqual(l3Symbols({ BITFINEX_L3_SYMBOLS: 'tBTCUSD,tBTCUSD,https://invalid,tETHUSD' }), ['tBTCUSD', 'tETHUSD'])
const wires: Wire[] = []
const orders = new OrderArchive(':memory:')
const feed = new RawOrderStream(symbol, () => { const w = new Wire(); wires.push(w); return w }, () => now, orders.record)
function connect(early = false) {
  feed.start()
  const wire = wires.at(-1)!
  wire.open()
  assert.deepEqual(JSON.parse(wire.sent[0]), { event: 'conf', flags: 196608 })
  wire.push({ event: 'conf', status: 'OK', flags: 196608 })
  const sub = JSON.parse(wire.sent[1])
  assert.equal(sub.symbol, symbol)
  assert.equal(sub.prec, 'R0')
  if (!early) wire.push({ ...sub, event: 'subscribed', chanId: 7 })
  return wire
}
const snapshot = '[7,[[18446744073709551615,100,2],[2,100,4],[3,101,-6]],1]'
const app = Fastify()
const dir = mkdtempSync(join(tmpdir(), 'amt-archive-'))
const file = join(dir, 'test.sqlite')
const archive = new DepthArchive(file, true, 4)
const instrument = { id: 'BYBIT:PERPETUAL:BTCUSDT', venue: 'BYBIT', venueSymbol: 'BTCUSDT', base: 'BTC', quantityUnit: 'BASE' } as NormalizedInstrument
const id = instrument.id
const socket = new Wire()
const stream = new VenueDepthStream({
  adapter: { venue: 'BYBIT' } as VenueAdapter, instruments: [instrument], protocol: venueStreamProtocols().find(p => p.venue === 'BYBIT')!,
  factory: () => socket, now: () => now, config: {}, limit: 20, staleMs: 5000, snapshotOnly: false, record: archive.record,
})
const bybit = (u: number, ts = now) => ({ type: u === 1 ? 'snapshot' : 'delta', ts, topic: 'orderbook.50.BTCUSDT',
  data: { s: 'BTCUSDT', u, seq: u, b: [['100', String(u)]], a: [['101', '2.5']] } })
try {
  registerBookRoutes(app, archive, [feed], orders)
  const wire = connect()
  wire.push(snapshot)
  wire.push([7, 'cs', crc32('2:4:3:-6:18446744073709551615:2') | 0, 2])
  assert.equal(feed.snapshot().checks, 1)
  wire.push([7, 'hb', 3])
  wire.push([7, [2, 0, 1], 4])
  const book = (await app.inject('/api/venues/l3')).json().data.book
  assert.deepEqual(book.orders.bids, [{ id: '18446744073709551615', price: 100, quantity: 2, side: 'bid' }])
  assert.equal(book.sequence, 4)
  assert.equal((await app.inject('/api/venues/l3?symbol=tINVALID')).statusCode, 400)
  now += 30001
  assert.equal(feed.snapshot().orders, null)
  wire.push([7, [4, 99, 1], 6])
  assert.equal(feed.snapshot().error, 'SEQUENCE')
  feed.stop()
  for (const [data, failure] of [[[8, 'hb', 2], 'CHANNEL'], [[7, [[1, 1, 1], [1, 2, -1]], 2], 'INVALID_SNAPSHOT'], [[7, 'cs', 1, 2], 'CHECKSUM'],
    [[7, [3, 99, -3], 2], 'ORDER'], ['invalid', 'INVALID_FRAME']] as const) {
    const current = connect()
    current.push(snapshot)
    wire.push(snapshot)
    assert.equal(feed.snapshot().state, 'LIVE')
    current.push(data)
    assert.equal(feed.snapshot().orders, null)
    assert.equal(feed.snapshot().error, failure)
    feed.stop()
  }

  // The API should expose only accepted revisions and an explicit gap for
  // each lost connection. A late old socket, checksums and heartbeats add none.
  orders.flush()
  const endpoint = '/api/venues/l3/replay?instrument=' + encodeURIComponent(symbol)
  const catalog = (await app.inject('/api/venues/l3/history')).json().data
  assert.equal(catalog.instruments.length, 1)
  assert.equal(catalog.instruments[0].id, symbol)
  const { first, lastId } = catalog.instruments[0]
  const replayed = (await app.inject(endpoint)).json().data.frames
  assert.equal(replayed.length, 13)
  assert.deepEqual(replayed.slice(0, 3).map((f: { kind: string }) => f.kind), ['snapshot', 'update', 'gap'])
  assert.equal(replayed[0].orders.bids[0].id, '18446744073709551615')
  assert.equal(replayed[1].sequence, 4)
  assert.equal(replayed[1].change.quantity, 0)
  assert.deepEqual(replayed[1].orders, book.orders)
  assert.equal(replayed[2].orders, null)
  assert.equal(replayed[2].at, first + 30000)
  assert.equal(replayed.at(-1).id, lastId)
  const seek = await app.inject(endpoint + '&at=' + first + '&limit=1')
  assert.deepEqual(seek.json().data.frames, [replayed[1]])
  const compressed = await app.inject({ url: endpoint + '&before=' + replayed[2].id, headers: { 'accept-encoding': 'gzip, deflate' } })
  assert.equal(compressed.headers['content-encoding'], 'gzip')
  assert.deepEqual(JSON.parse(gunzipSync(compressed.rawPayload).toString()).data.frames, replayed.slice(0, 2))
  assert.deepEqual((await app.inject(endpoint + '&after=1&end=3')).json().data.frames, replayed.slice(1, 3))
  for (const query of ['limit=65', 'at=1&after=1', 'limit=-1', 'after=1&before=2', 'at=9007199254740992']) {
    assert.equal((await app.inject(endpoint + '&' + query)).statusCode, 400)
  }
  assert.equal((await app.inject('/api/venues/l3/replay?instrument=tOTHER')).statusCode, 400)
  assert.equal((await app.inject('/api/venues/l3')).json().data.book.orders, null)
  assert.deepEqual(archive.ranges(), [])

  const early = connect(true)
  early.push(snapshot)
  early.push([7, [2, 100, 3], 2])
  orders.flush()
  assert.equal(orders.ranges()[0].lastId, lastId, 'never persist before identity is verified')
  assert.equal(feed.snapshot().state, 'SYNCING', 'snapshot may precede subscription acknowledgement')
  const ack = { ...JSON.parse(early.sent[1]), event: 'subscribed', chanId: 7 }
  early.push(ack)
  assert.equal(feed.snapshot().state, 'LIVE')
  assert.equal(feed.snapshot().orders?.bids[1].quantity, 3)
  orders.flush()
  assert.deepEqual(orders.page(symbol, { after: lastId }).map(row => row.sequence), [1, 2])
  feed.stop()
  orders.flush()
  const boundary = orders.ranges()[0].lastId
  for (const mismatch of [{ ...ack, chanId: 9 }, { ...ack, symbol: 'tOTHER' }]) {
    const waiting = connect(true)
    waiting.push(snapshot)
    waiting.push(mismatch)
    assert.equal(feed.snapshot().state, 'DISCONNECTED')
    feed.stop()
  }
  const flood = connect(true)
  for (let i = 0; i <= 64; i++) flood.push([7, 'hb', i + 1])
  assert.equal(feed.snapshot().state, 'DISCONNECTED')
  feed.stop()
  orders.flush()
  assert.equal(orders.ranges()[0].lastId, boundary, 'unverified frames must be discarded')
  stream.start()
  socket.open()
  socket.push(bybit(1))
  socket.push(bybit(2))
  socket.push(bybit(3, now + 200))
  archive.flush()
  assert.equal(archive.page(id, {}).length, 2, 'no future or speculative frame')
  const start = now
  now += 300
  socket.push(bybit(4))
  socket.push(bybit(6))
  archive.flush()
  const frames = archive.page(id, {})
  assert.deepEqual(frames.map(row => row.depth?.sequence ?? null), ['1', '2', '3', '4', null])
  assert.deepEqual(frames.map(row => row.at), [start, start, start + 200, start + 300, start + 300])
  assert.equal(archive.ranges()[0].unit, 'BTC')
  assert.equal((await app.inject('/api/venues/history')).json().data.state, 'RECORDING')
  const replay = (params: string) => app.inject('/api/venues/replay?instrument=' + encodeURIComponent(id) + '&' + params)
  assert.deepEqual((await replay('at=' + (start - 1))).json().data.frames, [])
  assert.deepEqual((await replay('at=' + (start + 199) + '&limit=1')).json().data.frames, [frames[1]])
  assert.deepEqual((await replay('after=2&end=4')).json().data.frames, frames.slice(2, 4))
  assert.deepEqual((await replay('before=4&limit=2')).json().data.frames, frames.slice(1, 3))
  for (const invalid of ['after=2&at=2', 'limit=0', 'limit=257', 'before=-1', 'at=1&at=2', 'after=1e4', 'bogus=1']) {
    assert.equal((await replay(invalid)).statusCode, 400)
  }
  const side = (d: number) => Array.from({ length: 20 }, (_, i) =>
    ({ price: 100 + d * (i + 1), quantity: Math.PI, quantityUnit: 'BASE' as const }))
  const depth: NormalizedDepth = { venue: 'BYBIT', venueSymbol: instrument.venueSymbol, instrumentId: id, knownAt: now,
    sequence: '123456', bids: side(-1), asks: side(1) }
  for (let i = 0; i < 14000; i++) archive.record(instrument, ++now, depth)
  archive.flush()
  assert.equal(archive.status().state, 'RECORDING')
  assert(archive.ranges()[0].firstId > 1)
  assert.equal((await replay('after=2')).statusCode, 410)
  assert(statSync(file).size <= 4 * 1048576)
  assert.equal(archive.page(id, { at: now })[0].depth?.bids[19].quantity, Math.PI)
  archive.close()
  const resumed = new DepthArchive(file)
  try {
    const [previous, marker] = resumed.page(id, { before: 99999, limit: 2 })
    assert.equal(previous.depth?.asks.length, 20)
    assert.equal(marker.depth, null)
  } finally { resumed.close() }
  const paused = new DepthArchive(file, false)
  try {
    paused.record(instrument, ++now, depth)
    paused.flush()
    assert.equal(paused.status().state, 'DISABLED')
    assert.equal(paused.ranges()[0].last, now - 1)
  } finally { paused.close() }
  const lowSpace = new DepthArchive(join(dir, 'low.sqlite'), true, 4, Number.MAX_SAFE_INTEGER)
  try {
    lowSpace.record(instrument, now, depth)
    lowSpace.flush()
    assert.equal(lowSpace.status().state, 'LOW_SPACE')
    assert.deepEqual(lowSpace.ranges(), [])
  } finally { lowSpace.close() }
  console.log('L3 raw IDs, CRC, recorded orders, compressed pages, gaps, isolation and L2 recording, seek, restart, retention and API passed')
} finally {
  stream.stop()
  feed.stop()
  orders.close()
  await app.close()
  rmSync(dir, { recursive: true, force: true })
}
