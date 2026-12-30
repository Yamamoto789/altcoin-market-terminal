// The MBO bridge decoder against its contract and both L3 books. Synthetic
// frames only: this script never connects to a venue, provider or database.
import assert from 'node:assert/strict'
import { ReferenceL3Book, WasmL3Book, type L3Book, type Order } from '../server/compute/l3Book.ts'
import { loadMarketModule } from '../server/compute/loadModule.ts'
import { MboProtocol, type MboEvent, type MboVenue } from '../server/venues/mboProtocol.ts'

const CAPACITY = 512
const MAX_ID = '18446744073709551615'
const bid = (id: string, price: number, quantity: number): Order => ({ id, side: 'bid', price, quantity })
const ask = (id: string, price: number, quantity: number): Order => ({ id, side: 'ask', price, quantity })
const identity = { channel: 'mbo', venue: 'BINANCE', symbol: 'BTCUSDT' }
const text = (fields: object) => JSON.stringify({ ...identity, ...fields })
const snapshot = (sequence: unknown, orders: unknown) => text({ type: 'snapshot', sequence, orders })
const update = (sequence: unknown, ...orders: unknown[]) => text({ type: 'update', sequence, orders })
const heartbeat = (sequence: unknown) => text({ type: 'heartbeat', sequence })
const base = [bid('1', 100, 2), ask('2', 101, 3)]
const open = (sequence = 10, orders = base) => {
  const protocol = new MboProtocol('BINANCE', 'BTCUSDT')
  assert.deepEqual(protocol.accept(snapshot(sequence, orders)), { snapshot: true, orders, sequence })
  return protocol
}

const wasm = loadMarketModule()
const createBooks = (): L3Book[] => [new ReferenceL3Book(CAPACITY), ...wasm ? [new WasmL3Book(wasm, CAPACITY)] : []]

let rejected = 0
/** The frame must throw, clear the state and leave the instance usable for a snapshot. */
function reject(frame: unknown, code: string, protocol = open()) {
  const label = String(frame).slice(0, 200)
  assert.throws(() => protocol.accept(frame as string), (error: unknown) => error instanceof Error && error.message === code, `${code}: ${label}`)
  const state = protocol as unknown as { sides: Map<string, string>; counts: object; sequence: number | null }
  assert.equal(state.sides.size, 0, label)
  assert.deepEqual(state.counts, { bid: 0, ask: 0 }, label)
  assert.equal(state.sequence, null, label)
  assert.throws(() => protocol.accept(update(11, bid('1', 100, 1))), /^Error: MBO_NO_SNAPSHOT$/, label)
  assert.throws(() => protocol.accept(heartbeat(10)), /^Error: MBO_NO_SNAPSHOT$/, label)
  assert.equal(protocol.accept(snapshot(3, base))?.sequence, 3, label)
  assert.equal(protocol.accept(update(4, bid('1', 0, 0)))?.sequence, 4, label)
  rejected++
}

// 1. Subscription and identity per venue.
const symbols: Record<MboVenue, string> = { BINANCE: 'BTCUSDT', OKX: 'BTC-USDT-SWAP', BYBIT: 'BTCUSDT' }
for (const venue of ['BINANCE', 'OKX', 'BYBIT'] as const) {
  const symbol = symbols[venue]
  const protocol = new MboProtocol(venue, symbol)
  assert.equal(protocol.subscribe(), `{"op":"subscribe","channel":"mbo","venue":"${venue}","symbol":"${symbol}"}`)
  const frame = (fields: object) => JSON.stringify({ channel: 'mbo', venue, symbol, ...fields })
  assert.deepEqual(protocol.accept(frame({ type: 'snapshot', sequence: 0, orders: base })), { snapshot: true, orders: base, sequence: 0 })
  assert.equal(protocol.accept(frame({ type: 'heartbeat', sequence: 0 })), null)
  assert.deepEqual(protocol.accept(frame({ type: 'update', sequence: 1, orders: [bid('3', 99, 1)] })), { snapshot: false, orders: [bid('3', 99, 1)], sequence: 1 })
}
for (const field of [{ venue: 'OKX' }, { venue: 'BYBIT' }, { venue: 'binance' }, { venue: null }, { symbol: 'ETHUSDT' }, { symbol: 'btcusdt' }, { symbol: '' }, { symbol: 1 }]) {
  reject(text({ type: 'snapshot', sequence: 11, orders: base, ...field }), 'MBO_IDENTITY')
  reject(text({ type: 'update', sequence: 11, orders: [bid('1', 100, 1)], ...field }), 'MBO_IDENTITY')
  reject(text({ type: 'heartbeat', sequence: 10, ...field }), 'MBO_IDENTITY')
}

// 2. Valid transitions.
{
  const protocol = open(10, [bid('5', 100, 1), bid('1', 100, 2), ask(MAX_ID, 101, 3), ask('18446744073709551614', 101, 1), bid('3', 99.5, 5e-324)])
  const change = (sequence: number, order: Order) => assert.deepEqual(protocol.accept(update(sequence, order)), { snapshot: false, orders: [order], sequence })
  assert.equal(protocol.accept(heartbeat(10)), null)
  assert.equal(protocol.accept(heartbeat(10)), null, 'heartbeats repeat')
  change(11, bid('9', 100, 1)) // insert
  change(12, bid('9', 100, 0.25)) // smaller
  change(13, bid('9', 98, 7)) // moved
  change(14, bid('9', 0, 0)) // deleted
  change(15, bid('9', 100, 1)) // the same ID arrives again
  assert.deepEqual(protocol.accept(update(16, bid(MAX_ID.slice(1), 1, 1)))?.orders[0].id, '8446744073709551615')
  // A delete with negative zeros comes out clean.
  const removed = protocol.accept(text({ type: 'update', sequence: 17, orders: ['-0'] }).replace('"-0"', '{"id":"9","side":"bid","price":-0,"quantity":-0.0}'))
  assert.deepEqual(removed?.orders, [bid('9', 0, 0)])
  assert.equal(protocol.accept(heartbeat(17)), null)
  // Snapshots replace everything, whatever their sequence.
  for (const sequence of [500, 17, 0]) assert.equal(protocol.accept(snapshot(sequence, base))?.sequence, sequence)
  change(1, ask('5', 105, 1)) // was a bid before the snapshot
  reject(update(2, ask(MAX_ID, 0, 0)), 'MBO_UNKNOWN_ORDER', protocol)
}
{
  // Results are not shared with the state.
  const protocol = open()
  const first = protocol.accept(update(11, bid('3', 99, 1))) as MboEvent
  Object.assign(first.orders[0], { id: '4', side: 'ask' })
  first.sequence = 99
  assert.deepEqual(protocol.accept(update(12, bid('3', 0, 0)))?.orders, [bid('3', 0, 0)])
  // Instances are independent.
  const other = new MboProtocol('BINANCE', 'BTCUSDT')
  assert.throws(() => other.accept(update(13, bid('1', 100, 1))), /MBO_NO_SNAPSHOT/)
  assert.equal(protocol.accept(heartbeat(12)), null)
}

// 3. Sequences.
for (const sequence of [0, 9, 10, 12, 1e6]) reject(update(sequence, bid('1', 100, 1)), 'MBO_SEQUENCE')
for (const sequence of [0, 9, 11, 12]) reject(heartbeat(sequence), 'MBO_SEQUENCE')
for (const sequence of ['11', 10.5, -1, null, true, [11], 2 ** 53]) {
  reject(update(sequence, bid('1', 100, 1)), 'MBO_SEQUENCE')
  reject(snapshot(sequence, base), 'MBO_SEQUENCE')
  reject(heartbeat(sequence), 'MBO_SEQUENCE')
}
{
  const protocol = open(Number.MAX_SAFE_INTEGER - 1)
  assert.equal(protocol.accept(update(Number.MAX_SAFE_INTEGER, bid('1', 100, 1)))?.sequence, Number.MAX_SAFE_INTEGER)
  reject(update(Number.MAX_SAFE_INTEGER + 1, bid('1', 100, 1)), 'MBO_SEQUENCE', protocol)
}

// 4. Envelopes, foreign frames and aggregated depth.
const oversized = snapshot(11, base) + ' '.repeat(256 * 1024)
for (const frame of ['', ' ', 'ping', 'pong', '{', '[]', '{}', 'null', '1', '"mbo"', 'NaN', `[${update(11, bid('1', 100, 1))}]`, update(11, bid('1', 100, 1)) + '{}',
  oversized, undefined, null, 5, {}, Buffer.from(heartbeat(10)),
  text({ type: 'snapshot', orders: base }), text({ type: 'snapshot', sequence: 11 }), text({ type: 'update', sequence: 11 }),
  text({ type: 'heartbeat' }), text({ type: 'heartbeat', sequence: 10, orders: [] }), text({ sequence: 11, orders: base }),
  text({ type: 'update', sequence: 11, orders: [bid('1', 100, 1)], ts: 1 }), text({ type: 'update', sequence: 11, orders: [bid('1', 100, 1)], aggregated: true }),
  ...['delta', 'trade', 'l2', 'SNAPSHOT', '', null].map(type => text({ type, sequence: 11, orders: [bid('1', 100, 1)] })),
  ...['l2', 'depth', 'books', 'trades', 'MBO', '', null].map(channel => text({ channel, type: 'snapshot', sequence: 11, orders: base })),
  // Public frames of the venues.
  { e: 'depthUpdate', E: 1, T: 1, s: 'BTCUSDT', U: 11, u: 11, pu: 10, b: [['100', '1']], a: [['101', '1']] },
  { stream: 'btcusdt@depth', data: { e: 'depthUpdate', s: 'BTCUSDT', b: [], a: [] } },
  { e: 'aggTrade', E: 1, s: 'BTCUSDT', a: 11, p: '100', q: '1', f: 1, l: 2, T: 1, m: true },
  { arg: { channel: 'books', instId: 'BTC-USDT-SWAP' }, action: 'snapshot', data: [{ bids: [['100', '1', '0', '4']], asks: [['101', '1', '0', '2']], seqId: 11, prevSeqId: -1 }] },
  { arg: { channel: 'trades', instId: 'BTC-USDT-SWAP' }, data: [{ instId: 'BTC-USDT-SWAP', tradeId: '11', px: '100', sz: '1', side: 'buy', ts: '1' }] },
  { topic: 'orderbook.50.BTCUSDT', type: 'snapshot', ts: 1, data: { s: 'BTCUSDT', b: [['100', '1']], a: [['101', '1']], u: 11, seq: 11 } },
  { topic: 'publicTrade.BTCUSDT', type: 'snapshot', ts: 1, data: [{ i: '11', T: 1, p: '100', v: '1', S: 'Buy', s: 'BTCUSDT' }] },
].map(frame => frame !== null && typeof frame === 'object' && !Buffer.isBuffer(frame) && Object.keys(frame).length ? JSON.stringify(frame) : frame)) reject(frame, 'MBO_FORMAT')
{
  // Errors never quote the provider.
  const protocol = open()
  assert.throws(() => protocol.accept('{"token":"abc" secret'), (error: Error) => error.message === 'MBO_FORMAT' && error.cause === undefined)
}

// 5. Orders. Every case fails in a snapshot and in an update.
const row = (fields: object) => ({ ...bid('7', 99, 1), ...fields })
const badIds = ['', '0', '00', '01', '-1', '+1', '1.0', '1e3', '0x1', ' 1', '1 ', '1\n', 'a', '١', '18446744073709551616', '99999999999999999999', '100000000000000000000',
  7, 0, 2 ** 53, 1.5, null, true, ['7'], {}]
const badNumbers = [[0, 1], [-1, 1], [99, 0], [99, -1], [-1, 0], [0, -1], [-1, -1], ['99', 1], [99, '1'], ['0', '0'], [null, 1], [99, null], [null, null], [true, 1], [[99], 1]]
const badRows: [unknown, string][] = [
  ...badIds.flatMap((id): [unknown, string][] => [[row({ id }), 'MBO_ORDER'], [row({ id, price: 0, quantity: 0 }), 'MBO_ORDER']]),
  ...['buy', 'sell', 'BID', 'Ask', '', 0, null, ['bid']].map((side): [unknown, string] => [row({ side }), 'MBO_ORDER']),
  ...badNumbers.map(([price, quantity]): [unknown, string] => [row({ price, quantity }), 'MBO_ORDER']),
  // Aggregated levels, trades and incomplete rows.
  ...[null, 7, '7', [], {}, [99, 1], ['99', '1'], ['7', 'bid', 99, 1], { price: 99, quantity: 1 }, { side: 'bid', price: 99, quantity: 1 }, { id: '7', price: 99, quantity: 1 },
    { id: '7', side: 'bid', quantity: 1 }, { id: '7', side: 'bid', price: 99 }, { id: '7', side: 'bid', price: 99, size: 1 },
    row({ count: 3 }), row({ orderCount: 1 }), row({ tradeId: '1' }), row({ ts: 1 })].map((value): [unknown, string] => [value, 'MBO_FORMAT']),
]
for (const [value, code] of badRows) {
  reject(update(11, value), code)
  reject(snapshot(11, [...base, value]), code)
  reject(snapshot(11, [value, ...base]), code)
}
for (const literal of ['1e400', '-1e400']) for (const field of ['price', 'quantity']) {
  reject(update(11, row({ [field]: 'X' })).replace('"X"', literal), 'MBO_ORDER')
}
for (const literal of ['NaN', 'Infinity', '.5', '1.', '01']) reject(update(11, row({ price: 'X' })).replace('"X"', literal), 'MBO_FORMAT')
reject(update(11, row({})).replace('"side"', '"__proto__":{},"side"'), 'MBO_FORMAT')

// 6. One order per update, known deletes, fixed sides.
reject(update(11), 'MBO_FORMAT')
reject(update(11, bid('1', 100, 1), bid('3', 99, 1)), 'MBO_FORMAT')
for (const orders of [null, {}, '1', bid('1', 100, 1), { 0: bid('1', 100, 1), length: 1 }]) {
  reject(text({ type: 'update', sequence: 11, orders }), 'MBO_FORMAT')
  reject(snapshot(11, orders), 'MBO_SNAPSHOT')
}
reject(update(11, bid('3', 0, 0)), 'MBO_UNKNOWN_ORDER')
{
  const protocol = open()
  protocol.accept(update(11, bid('3', 99, 1)))
  protocol.accept(update(12, bid('3', 0, 0)))
  reject(update(13, bid('3', 0, 0)), 'MBO_UNKNOWN_ORDER', protocol)
}
reject(update(11, ask('1', 0, 0)), 'MBO_SIDE')
reject(update(11, ask('1', 102, 1)), 'MBO_SIDE')

// 7. Snapshot shape and capacity.
const side = (make: typeof bid, count: number, first: number, price: number) => Array.from({ length: count }, (_, i) => make(String(first + i), price, 1))
const full = [...side(bid, CAPACITY, 1, 100), ...side(ask, CAPACITY, 1_001, 101)]
for (const orders of [[], [base[0]], [base[1]], [...base, bid('1', 99, 1)], [...base, ask('1', 102, 1)], [...base, bid('3', 0, 0)], [...base, bid('1', 0, 0)],
  [...full, bid('5000', 99, 1)], [...full, ask('5000', 102, 1)]]) reject(snapshot(11, orders), 'MBO_SNAPSHOT')
reject(snapshot(11, [...side(bid, CAPACITY + 1, 1, 100), base[1]].map((order, i) => ({ ...order, id: String(i + 1) }))), 'MBO_CAPACITY')
reject(snapshot(11, [base[0], ...side(ask, CAPACITY + 1, 1_001, 101)]), 'MBO_CAPACITY')
reject(update(11, bid('5000', 99, 1)), 'MBO_CAPACITY', open(10, full))
reject(update(11, ask('5000', 102, 1)), 'MBO_CAPACITY', open(10, full))
{
  const protocol = open(10, full)
  protocol.accept(update(11, bid('1', 100, 9))) // a full side can still change
  protocol.accept(update(12, bid('2', 0, 0)))
  protocol.accept(update(13, bid('5000', 99, 1)))
  reject(update(14, bid('5001', 99, 1)), 'MBO_CAPACITY', protocol)
}
{
  // The longest rows still fit into one frame.
  const orders = full.map((order, i) => ({ ...order, id: String(2n ** 64n - 1n - BigInt(i)), price: 1.2345678901234568e-300, quantity: 1.2345678901234568e-300 }))
  const frame = snapshot(Number.MAX_SAFE_INTEGER, orders)
  assert(frame.length < 160 * 1024, `${frame.length}`)
  assert.equal(new MboProtocol('BINANCE', 'BTCUSDT').accept(frame)?.orders.length, 2 * CAPACITY)
}

// 8. Into the books: ties keep their wire order, and the book rejects what the decoder leaves to it.
for (const book of createBooks()) {
  const protocol = new MboProtocol('BINANCE', 'BTCUSDT')
  const feed = (frame: string) => {
    const event = protocol.accept(frame)
    return event === null || book.apply(event.snapshot, event.orders)
  }
  const queue = () => book.read(CAPACITY).bids.map(order => order.id).join()
  assert.equal(feed(snapshot(1, [bid('9', 100, 5), bid(MAX_ID, 100, 5), bid('4', 100, 5), bid('7', 99, 5), ask('5', 101, 5)])), true)
  assert.equal(queue(), `9,${MAX_ID},4,7`)
  assert.equal(feed(heartbeat(1)), true)
  assert.equal(feed(update(2, bid('9', 100, 1))), true)
  assert.equal(queue(), `9,${MAX_ID},4,7`, 'a smaller order keeps its place')
  assert.equal(feed(update(3, bid('9', 100, 2))), true)
  assert.equal(queue(), `${MAX_ID},4,9,7`, 'a larger order requeues')
  assert.equal(feed(update(4, bid(MAX_ID, 0, 0))), true)
  assert.equal(queue(), '4,9,7')
  assert.equal(feed(update(5, bid('8', 101, 1))), false, 'locked')
  assert.equal(feed(snapshot(6, [bid('1', 102, 1), ask('2', 101, 1)])), false, 'crossed')
  assert.equal(feed(snapshot(7, base)), true)
  assert.equal(feed(update(8, bid('1', 0, 0))), false, 'an emptied side')
  assert.equal(feed(snapshot(9, full)), true)
  assert.equal(book.read(CAPACITY).asks.length, CAPACITY)
}

// 9. A random session with a full book and hostile frames against a plain list.
let seed = 90210
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
const integer = (limit: number) => Math.floor(random() * limit)
const books = createBooks()
const protocol = new MboProtocol('BINANCE', 'BTCUSDT')
let model: Order[] = [], sequence = 0, nextId = 2n ** 63n, accepted = 0, faults = 0, fullest = 0
const fresh = (kind: Order['side']): Order => ({ id: String(nextId++), side: kind, price: 1_000 + (kind === 'bid' ? -1 - integer(40) : 1 + integer(40)), quantity: (1 + integer(20)) / 4 })
const count = (kind: Order['side']) => model.filter(order => order.side === kind).length
for (let round = 0; round < 20_000; round++) {
  if (!model.length || random() < 0.001) {
    model = [...Array.from({ length: 480 + integer(33) }, () => fresh('bid')), ...Array.from({ length: 480 + integer(33) }, () => fresh('ask'))]
    for (let i = model.length - 1; i > 0; i--) {
      const other = integer(i + 1);
      [model[i], model[other]] = [model[other], model[i]]
    }
    sequence = integer(1e6)
    const event = protocol.accept(snapshot(sequence, model))
    assert.deepEqual(event, { snapshot: true, orders: model, sequence })
    for (const book of books) assert.equal(book.apply(true, event!.orders), true)
  } else if (random() < 0.002) {
    const kind = random() < 0.5 ? 'bid' as const : 'ask' as const
    const known = model[integer(model.length)]
    const frames = [update(sequence + 2, known), update(sequence, known), heartbeat(sequence + 1), update(sequence + 1, bid(String(nextId), 0, 0)),
      update(sequence + 1, known, known), update(sequence + 1, { ...known, side: known.side === 'bid' ? 'ask' : 'bid' }), snapshot(sequence + 1, model.filter(order => order.side === kind))]
    assert.throws(() => protocol.accept(frames[integer(frames.length)]), /^Error: MBO_/)
    assert.throws(() => protocol.accept(update(sequence + 1, known)), /MBO_NO_SNAPSHOT/)
    model = []
    faults++
    continue
  } else if (random() < 0.1) {
    assert.equal(protocol.accept(heartbeat(sequence)), null)
    continue
  } else {
    const kind = random() < 0.5 ? 'bid' as const : 'ask' as const
    const index = integer(model.length), held = model[index], action = random()
    let order: Order
    if (action < 0.45 && count(kind) < CAPACITY) model.push(order = fresh(kind))
    else if (action < 0.75 && count(held.side) > 1) {
      model.splice(index, 1)
      order = { ...held, price: 0, quantity: 0 }
    } else {
      order = { ...held, price: random() < 0.6 ? held.price : fresh(held.side).price, quantity: (1 + integer(20)) / 4 }
      if (order.price === held.price && order.quantity <= held.quantity) model[index] = order
      else { model.splice(index, 1); model.push(order) }
    }
    const event = protocol.accept(update(++sequence, order))
    assert.deepEqual(event, { snapshot: false, orders: [order], sequence })
    for (const book of books) assert.equal(book.apply(false, event!.orders), true, `${book.engine} round ${round}`)
  }
  accepted++
  if (count('bid') === CAPACITY || count('ask') === CAPACITY) fullest++
  if (round % 20 === 0) {
    const bids = model.filter(order => order.side === 'bid').sort((a, b) => b.price - a.price)
    const asks = model.filter(order => order.side === 'ask').sort((a, b) => a.price - b.price)
    for (const book of books) assert.deepEqual(book.read(CAPACITY), { bids, asks }, `${book.engine} round ${round}`)
  }
}
assert(faults > 10 && fullest > 100, `${faults} faults, ${fullest} full`)

console.log(`MBO bridge passed: ${rejected} invalid frames, ${accepted} random frames in ${books.map(b => b.engine).join(" + ")}, ${faults} faults, ${fullest} at capacity`)
