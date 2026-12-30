import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { registerBookRoutes } from '../server/api/bookRoutes.ts'
import { OrderArchive } from '../server/storage/orderArchive.ts'
import { RawOrderStream } from '../server/venues/l3Stream.ts'
import { externalOrderSources } from '../server/venues/orderSources.ts'
import { HyperliquidL4 } from '../server/venues/hyperliquidL4.ts'
import type { WebSocketEventLike } from '../server/venues/streamTypes.ts'

const url = 'wss://example.invalid/private-feed-path'
const env = { BINANCE_MBO_WS_URL: url, OKX_MBO_WS_URL: url, BYBIT_MBO_WS_URL: url, HYPERLIQUID_L4_WS_URL: 'ws://127.0.0.1:8000/ws' }
const sources = externalOrderSources(env)
assert.deepEqual(sources.map(source => source.id), ['BINANCE:BTCUSDT', 'OKX:BTC-USDT-SWAP', 'BYBIT:BTCUSDT', 'HYPERLIQUID:BTC'])
assert.equal(externalOrderSources({ ...env, VENUE_L3_ENABLED: 'false' }).length, 0)
assert.equal(externalOrderSources({ ...env, OKX_L3_SYMBOLS: 'BTC-USDT-SWAP,ETH-USDT-SWAP' }).length, 5)
for (const invalid of ['ws://outside.invalid', 'https://outside.invalid/', 'bad-url', 'wss://a:b@example.invalid', 'wss://example.invalid/#secret']) {
  assert.equal(externalOrderSources({ BINANCE_MBO_WS_URL: invalid })[0].unavailable, 'INVALID_CONFIG')
}
for (const source of externalOrderSources({})) {
  let connects = 0
  const feed = new RawOrderStream(source.market, () => { connects++; throw Error() }, Date.now, undefined, source)
  feed.start()
  assert.equal(connects, 0)
  assert.equal(feed.snapshot().state, 'DISCONNECTED')
  assert.equal(feed.snapshot().orders, null)
  assert.equal(feed.snapshot().error, source.venue === 'HYPERLIQUID' ? 'NEEDS_NODE' : 'NEEDS_PROVIDER')
  feed.stop()
}

const max = '18446744073709551615'
const resting = (oid: number | string, side = 'B', limitPx = '100') => ({
  coin: 'BTC', side, limitPx, sz: '1.25', oid, user: 'omitted-owner', isTrigger: false,
})
const frame = (data: object) => JSON.stringify({ channel: 'l4Book', data }).replaceAll('"' + max + '"', max)
const snapshot = frame({ Snapshot: { coin: 'BTC', time: 123, height: 500,
  levels: [Array.from({ length: 900 }, (_, i) => resting(i + 1)), [resting(1000, 'A', '101')]] } })
const edit = (oid: number | string, raw_book_diff: unknown) => ({ oid, coin: 'BTC', px: '100', raw_book_diff })
const update = (height: number, book_diffs: object[], order_statuses: object[] = []) =>
  frame({ Updates: { time: 124, height, order_statuses, book_diffs } })
const seeded = () => {
  const protocol = new HyperliquidL4('BTC')
  assert.equal(protocol.accept(snapshot)!.orders.length, 101)
  return protocol
}
const first = update(504, [edit(1, 'remove'), edit(max, { new: { sz: '2.25', insertBefore: 2 } })],
  [{ status: 'open', order: resting(max) }])
const second = update(505, [edit(max, { update: { origSz: '2.25', newSz: '1.5' } }), edit(2, 'remove')])
const hl = seeded()
assert.deepEqual(hl.accept(first)!.orders[0], { id: max, side: 'bid', price: 100, quantity: 2.25 })
const changed = hl.accept(second)!
assert.equal(changed.orders[0].quantity, 1.5)
assert.equal(changed.orders[99].id, '101', 'reveals the previous tail')
assert.equal(hl.accept(update(506, [], [])), null)
assert.equal(hl.accept(snapshot)!.orders[0].id, '1')
for (const bad of [update(500, []), update(501, [edit(9000, 'remove')]), update(501, [edit(2, { update: { origSz: '99', newSz: '1' } })]),
  update(501, [edit(2000, { new: { sz: '1' } })]), update(501, [edit(2000, { new: { sz: '1', insertBefore: 8888 } })],
    [{ status: 'open', order: resting(2000) }]), update(501, [{ ...edit(1, 'remove'), coin: 'ETH' }]),
  snapshot.replace('"coin":"BTC"', '"coin":"ETH"'), snapshot.replace('"oid":2,', '"oid":1,'),
  snapshot.replace('"limitPx":"101"', '"limitPx":"100"'), '{"channel":"l2Book","data":{}}', 'bad JSON']) {
  const protocol = seeded()
  assert.throws(() => protocol.accept(bad))
  assert.throws(() => protocol.accept(first), /L4_HEIGHT/)
}

class Socket {
  readyState = 1
  sent = ''
  callbacks = new Map<string, (event: WebSocketEventLike) => void>()
  addEventListener(name: string, callback: (event: WebSocketEventLike) => void) { this.callbacks.set(name, callback) }
  send(text: string) { this.sent = text }
  close() { this.callbacks.get('close')?.({}) }
  push(data: string) { this.callbacks.get('message')?.({ data }) }
  open() { this.callbacks.get('open')?.({}) }
}
const db = new OrderArchive(':memory:')
const app = Fastify()
const sockets = sources.map(() => new Socket())
let now = 1_000_000
const feeds = sources.map((source, i) => new RawOrderStream(source.market, endpoint => {
  assert.equal(endpoint, source.url)
  return sockets[i]
}, () => now, db.record, source))
try {
  registerBookRoutes(app, null, feeds, db)
  for (const [i, source] of sources.entries()) {
    const { venue, market: symbol, id } = source
    const socket = sockets[i], feed = feeds[i]
    feed.start()
    socket.open()
    assert.equal(feed.snapshot().state, 'SYNCING')
    if (venue === 'HYPERLIQUID') {
      const request = { method: 'subscribe', subscription: { type: 'l4Book', coin: 'BTC' } }
      assert.deepEqual(JSON.parse(socket.sent), request)
      socket.push(JSON.stringify({ channel: 'subscriptionResponse', data: request }))
      socket.push(snapshot)
      socket.push(first)
      socket.push(second)
    } else {
      assert.deepEqual(JSON.parse(socket.sent), { op: 'subscribe', channel: 'mbo', venue, symbol })
      const msg = (type: string, sequence: number, orders?: object[]) => JSON.stringify({ channel: 'mbo', venue, symbol, type, sequence, orders })
      const bid = { id: max, side: 'bid', price: 95 + i, quantity: 2 }
      socket.push(msg('snapshot', 0, [bid, { id: '23', side: 'ask', price: 101, quantity: 2 }]))
      assert.equal(feed.snapshot().sequence, 0)
      socket.push(msg('heartbeat', 0))
      socket.push(msg('update', 1, [{ ...bid, quantity: 3 }]))
      socket.push(msg('update', 2, [{ ...bid, quantity: 1.5 }]))
    }
    const response = await app.inject('/api/venues/l3?symbol=' + encodeURIComponent(id))
    assert(!response.body.includes('private-feed-path') && !response.body.includes('omitted-owner'))
    const live = response.json().data.book
    assert.equal(live.state, 'LIVE')
    assert.equal(live.venue, venue)
    assert.equal(live.orders.bids[0].id, max)
    assert.equal(live.orders.bids[0].quantity, 1.5)
    now++
    socket.push(venue === 'HYPERLIQUID' ? update(505, []) : JSON.stringify({ channel: 'mbo', venue, symbol, type: 'heartbeat', sequence: 99 }))
    assert.equal(feed.snapshot().state, 'DISCONNECTED')
    assert.equal(feed.snapshot().orders, null)
    feed.stop()
    db.flush()
    const path = '/api/venues/l3/replay?instrument=' + encodeURIComponent(id)
    const frames = (await app.inject(path)).json().data.frames
    assert.equal(frames.length, 4)
    assert.deepEqual(frames[2].orders, live.orders)
    assert.equal(frames[3].kind, 'gap')
    assert.equal(frames[3].orders, null)
    const tail = db.page(id, { before: Number.MAX_SAFE_INTEGER, limit: 2 })
    assert.deepEqual(tail, frames.slice(-2), 'smoke checks compare the last live revision and gap')
    assert.deepEqual((await app.inject(path + '&at=' + (now - 1) + '&limit=1')).json().data.frames, [frames[2]])
    assert.equal(feed.snapshot().orders, null, 'no replay can restart the live book')
  }
  assert.equal((await app.inject('/api/venues/l3')).json().data.book.symbol, sources[0].id)
  const history = (await app.inject('/api/venues/l3/history')).json().data
  assert.equal(history.instruments.length, 4)
  for (const source of sources) assert.equal(db.ranges().find(r => r.id === source.id)?.unit, source.venue)
  assert.equal(db.page('BINANCE:BTCUSDT', {})[0].orders?.bids[0].price, 95)
  assert.equal(db.page('BYBIT:BTCUSDT', {})[0].orders?.bids[0].price, 97)
  console.log('Four source subscriptions, L4 tail and priority, MBO isolation, gaps, API, recording and replay passed')
} finally {
  for (const feed of feeds) feed.stop()
  db.close()
  await app.close()
}
