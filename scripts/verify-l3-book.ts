// Both L3 engines must match a naive model exactly. Synthetic data only: this
// script never connects to a venue or opens the user database.
import assert from 'node:assert/strict'
import {
  createL3Book, MAX_L3_CAPACITY, MAX_L3_UPDATE_ORDERS, ReferenceL3Book, WasmL3Book, type L3Book, type Order,
} from '../server/compute/l3Book.ts'
import { venueModule } from '../server/compute/venueCore.ts'

const withEngine = <T>(mode: string, run: () => T): T => {
  const previous = process.env.AMT_COMPUTE_ENGINE
  process.env.AMT_COMPUTE_ENGINE = mode
  try { return run() } finally {
    if (previous === undefined) delete process.env.AMT_COMPUTE_ENGINE
    else process.env.AMT_COMPUTE_ENGINE = previous
  }
}
const module = withEngine('wasm', venueModule)
assert(module)
const engines: ((capacity: number) => L3Book)[] = [
  capacity => new ReferenceL3Book(capacity), capacity => new WasmL3Book(module, capacity),
]
const empty = { bids: [], asks: [] }
const bid = (id: string, price: number, quantity: number): Order => ({ id, side: 'bid', price, quantity })
const ask = (id: string, price: number, quantity: number): Order => ({ id, side: 'ask', price, quantity })
const ids = (book: L3Book, side: 'bids' | 'asks' = 'bids') => book.read(Infinity)[side].map(order => order.id).join()

// 1. Engine selection and limits.
assert.equal(withEngine('ts', () => createL3Book(5)).engine, 'ts')
for (const mode of ['auto', 'wasm', 'native']) assert.equal(withEngine(mode, () => createL3Book(5)).engine, 'rust-wasm')
assert.throws(() => new WasmL3Book(new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)), 5), /build:core/)
for (const create of engines) {
  for (const capacity of [0, -1, 1.5, NaN, Infinity, MAX_L3_CAPACITY + 1]) assert.throws(() => create(capacity), RangeError)
  create(MAX_L3_CAPACITY)
}

// 2. Contract cases, identical for both engines.
for (const create of engines) {
  const book = create(4)
  assert.deepEqual(book.read(5), empty)
  assert.equal(book.apply(false, [bid('1', 1, 1), ask('2', 2, 1)]), false, 'changes need a snapshot')
  assert.deepEqual(book.read(5), empty)

  const rows = [bid('1', 99, 5), bid('2', 100, 5), ask('5', 102, 5), bid('3', 100, 5), ask('6', 101, 5), bid('4', 100, 5), ask('7', 101, 5)]
  const input = structuredClone(rows)
  const full = { bids: [rows[1], rows[3], rows[5], rows[0]], asks: [rows[4], rows[6], rows[2]] }
  assert.equal(book.apply(true, rows), true)
  assert.deepEqual(rows, input, 'inputs stay unchanged')
  const expected = structuredClone(full)
  assert.deepEqual(book.read(9), expected)
  assert.deepEqual(book.read(Infinity), expected)
  assert.deepEqual(book.read(1.9), { bids: [bid('2', 100, 5)], asks: [ask('6', 101, 5)] })
  for (const limit of [0, -1, NaN, -Infinity]) assert.deepEqual(book.read(limit), empty)
  const copy = book.read(4)
  copy.bids[0].quantity = 999
  copy.asks.length = 0
  rows[1].quantity = 999
  assert.deepEqual(book.read(4), expected, 'callers cannot reach the state')
  assert.equal(book.apply(false, []), true)
  assert.deepEqual(book.read(4), expected)

  // Priority: equal and smaller quantities keep it, everything else requeues.
  assert.equal(book.apply(false, [bid('2', 100, 5), bid('3', 100, 1)]), true)
  assert.equal(ids(book), '2,3,4,1')
  assert.equal(book.read(2).bids[1].quantity, 1)
  assert.equal(book.apply(false, [bid('2', 100, 6)]), true)
  assert.equal(ids(book), '3,4,2,1')
  assert.equal(book.apply(false, [bid('3', 99, 1)]), true)
  assert.equal(ids(book), '4,2,1,3')
  // Rows apply in sequence, so a detour or a temporary increase costs priority.
  assert.equal(book.apply(false, [bid('4', 98, 5), bid('4', 100, 5)]), true)
  assert.equal(ids(book), '2,4,1,3')
  assert.equal(book.apply(false, [bid('2', 100, 9), bid('2', 100, 1)]), true)
  assert.equal(ids(book), '4,2,1,3')
  assert.equal(book.apply(false, [bid('4', 0, 0), bid('4', 100, 5)]), true)
  assert.equal(ids(book), '2,4,1,3')

  // Deletion goes by ID only. Unknown IDs are harmless.
  assert.equal(book.apply(false, [ask('2', 0, 0), ask('6', 55, 0), bid('77', -0, -0)]), true)
  assert.equal(ids(book), '4,1,3')
  assert.equal(ids(book, 'asks'), '7,5')
  // One ID rests on one side only.
  assert.equal(book.apply(false, [ask('1', 101, 5)]), true)
  assert.equal(ids(book), '4,3')
  assert.equal(ids(book, 'asks'), '7,1,5')

  // Truncation follows the whole update. The latest arrival at the worst price goes first.
  assert.equal(book.apply(true, [...['1', '2', '3', '4', '5'].map(id => bid(id, 10, 1)), ask('9', 11, 1)]), true)
  assert.equal(ids(book), '1,2,3,4')
  assert.equal(book.apply(false, [bid('5', 0, 0), bid('6', 10.5, 1), bid('1', 0, 0)]), true)
  assert.equal(ids(book), '6,2,3,4')
  assert.equal(book.apply(false, [bid('7', 10.5, 1)]), true)
  assert.equal(ids(book), '6,7,2,3')
  // Dropped orders return as new arrivals.
  assert.equal(book.apply(false, [bid('6', 0, 0), bid('8', 10, 1), bid('4', 10, 0.5)]), true)
  assert.equal(ids(book), '7,2,3,8')

  // IDs that share one double, or look like NaN as a double, stay distinct.
  const wide = ['18446744073709551615', '18446744073709551614', '9218868437227405313', '9007199254740993']
  assert.equal(book.apply(true, [...wide.map(id => bid(id, 1, 1)), ask('9007199254740992', 2, 1), ask('0', 2, 1)]), true)
  assert.equal(ids(book), wide.join())
  assert.equal(ids(book, 'asks'), '9007199254740992,0')
  assert.equal(book.apply(false, [bid(wide[1], 0, 0), ask('9007199254740992', 0, 0)]), true)
  assert.equal(ids(book), [wide[0], wide[2], wide[3]].join())
  assert.equal(ids(book, 'asks'), '0')

  // Adjacent doubles are different prices. Extreme values survive unchanged.
  const extreme = { bids: [bid('1', 0.1 + 0.2, 1), bid('2', 0.3, 2), bid('3', 5e-324, 5e-324)], asks: [ask('4', Number.MAX_VALUE, Number.MAX_VALUE)] }
  assert.equal(book.apply(true, [...extreme.bids].reverse().concat(extreme.asks)), true)
  assert.deepEqual(book.read(4), extreme)

  book.reset()
  assert.deepEqual(book.read(4), empty)
  assert.equal(book.apply(false, [bid('1', 1, 1), ask('2', 2, 1)]), false)

  const base = [bid('1', 10, 1), ask('2', 11, 1)]
  const numbers = [[0, 1], [-0, 1], [-5, 1], [-5, 0], [NaN, 1], [NaN, 0], [Infinity, 1], [-Infinity, 1], [5, NaN], [5, Infinity], [5, -1],
    [undefined, 0], [null, 0], [5, null], [5, undefined], ['5', 1], [5, '1'], [5n, 1]]
  const badIds = ['', '-1', '+1', '01', '00', '1.0', '1e3', '0x1', ' 1', '1\n', 'a', '18446744073709551616', '99999999999999999999',
    '100000000000000000000', 5, 5n, null, undefined]
  const malformed = [
    ...numbers.map(([price, quantity]) => ({ id: '8', side: 'bid', price, quantity })),
    ...badIds.flatMap(id => [{ id, side: 'bid', price: 5, quantity: 1 }, { id, side: 'bid', price: 0, quantity: 0 }]),
    ...['BID', 'buy', '', 0, null, undefined].map(side => ({ id: '8', side, price: 5, quantity: 1 })),
    {}, [], 5, null, undefined,
  ] as unknown as Order[]
  const rejected: [boolean, Order[]][] = [
    ...malformed.flatMap((row): [boolean, Order[]][] => [[true, [...base, row]], [true, [row, ...base]], [false, [row]], [false, [bid('3', 9, 1), row]]]),
    [true, []], [true, [base[0]]], [true, [base[1]]], [true, [...base, bid('1', 0, 0)]],
    [true, [bid('1', 10, 1), ask('2', 10, 1)]], [true, [bid('1', 11, 1), ask('2', 10, 1)]],
    [false, [bid('3', 11, 1)]], [false, [ask('3', 9.5, 1)]], [false, [bid('1', 0, 0)]], [false, [ask('1', 12, 1)]],
    [false, Array.from({ length: MAX_L3_UPDATE_ORDERS + 1 }, () => bid('9', 0, 0))],
  ]
  for (const [snapshot, updates] of rejected) {
    assert.equal(book.apply(true, base), true)
    assert.equal(book.apply(snapshot, updates), false, `${book.engine} accepted ${String(updates.at(-1)?.id)}`)
    assert.deepEqual(book.read(4), empty)
    assert.equal(book.apply(false, base), false, 'a failure needs a new snapshot')
  }
  // The largest update that both engines accept.
  const largest = Array.from({ length: MAX_L3_UPDATE_ORDERS - 1 }, (_, i) => bid(String(i), i + 1, 1))
  assert.equal(book.apply(true, [...largest, ask('99999', 1e6, 1)]), true)
  assert.deepEqual(book.read(4).bids, largest.slice(-4).reverse())
}

// 3. Random books against a plain list in arrival order.
let seed = 51423
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
const integer = (limit: number) => Math.floor(random() * limit)
let updates = 0, rejections = 0, ties = 0
for (const [capacity, rounds] of [[1, 3_000], [2, 3_000], [10, 6_000], [50, 4_000], [1_000, 400]]) {
  const books = engines.map(create => create(capacity))
  const tick = [0.1, 0.01, 1e-7, 2.5][integer(4)]
  // Neighbours in this range share a double.
  const firstId = [0n, 2n ** 53n, 2n ** 63n, 2n ** 64n - BigInt(capacity * 6)][integer(4)]
  let model: Order[] = []
  let middle = 50_000
  for (let round = 0; round < rounds; round++) {
    const snapshot = !model.length ? random() < 0.9 : random() < 0.01
    middle = Math.max(10_000, middle + integer(5) - 2)
    const rows: Order[] = []
    if (!snapshot) {
      // Moving through the book deletes the orders that were passed, as a venue would.
      for (const { id, side, price } of model) {
        if (side === 'bid' ? price >= middle * tick : price <= middle * tick) rows.push({ id, side, price: 0, quantity: 0 })
      }
    }
    for (let count = snapshot ? 4 + integer(capacity * 3) : integer(12); count > 0; count--) {
      const known = model.length && random() < 0.4 ? model[integer(model.length)] : undefined
      const id = known?.id ?? String(firstId + BigInt(integer(capacity * 6)))
      if (random() < 0.2) { rows.push({ id, side: random() < 0.5 ? 'bid' : 'ask', price: 0, quantity: 0 }); continue }
      const side = known && random() < 0.95 ? known.side : random() < 0.5 ? 'bid' : 'ask'
      // A few rows reach past the middle, so some updates cross or lock the book.
      const distance = random() < 0.002 ? -2 : random() < 0.6 ? 1 + integer(4) : 1 + integer(capacity)
      const resting = known && known.side === side && (side === 'bid' ? known.price < middle * tick : known.price > middle * tick)
      const price = resting && random() < 0.7 ? known.price : (middle + (side === 'bid' ? -distance : distance)) * tick
      rows.push({ id, side, price, quantity: (1 + integer(20)) / 4 })
    }
    if (random() < 0.002) rows.splice(integer(rows.length + 1), 0, bid('1', [NaN, -1, 0][integer(3)], 1))

    let next = snapshot ? [] : model.map(order => ({ ...order }))
    for (const row of rows) {
      const held = next.find(order => order.id === row.id)
      if (held && row.quantity > 0 && held.side === row.side && held.price === row.price && row.quantity <= held.quantity) {
        held.quantity = row.quantity
        continue
      }
      next = next.filter(order => order !== held)
      if (row.quantity > 0) next.push({ ...row })
    }
    // Array sorting is stable, so arrival decides between equal prices.
    const bids = next.filter(order => order.side === 'bid').sort((a, b) => b.price - a.price).slice(0, capacity)
    const asks = next.filter(order => order.side === 'ask').sort((a, b) => a.price - b.price).slice(0, capacity)
    const usable = (snapshot || model.length > 0) && rows.every(row => row.price > 0 || (row.price === 0 && row.quantity === 0))
      && bids.length > 0 && asks.length > 0 && bids[0].price < asks[0].price
    const expected = usable ? { bids, asks } : empty
    const kept = new Set<Order>([...expected.bids, ...expected.asks])
    model = next.filter(order => kept.has(order))
    if (usable && bids[1]?.price === bids[0].price) ties++
    const limit = random() < 0.5 ? capacity : integer(capacity + 2)
    for (const book of books) {
      const label = `${book.engine} capacity ${capacity} round ${round}`
      assert.equal(book.apply(snapshot, rows), usable, label)
      assert.deepEqual(book.read(limit), { bids: expected.bids.slice(0, limit), asks: expected.asks.slice(0, limit) }, label)
    }
    updates++
    if (!usable) rejections++
  }
}
assert(rejections > 100 && rejections < updates / 2, `${rejections} of ${updates}`)
assert(ties > updates / 10, `${ties} of ${updates}`)

// 4. A trap replaces the instance. Other books and later snapshots are unaffected.
const trapped = new WasmL3Book(module, 5), other = new WasmL3Book(module, 5)
const start = [bid('1', 1, 1), ask('2', 2, 1)]
for (const book of [trapped, other]) assert.equal(book.apply(true, start), true)
const internals = trapped as unknown as { core: { memory: WebAssembly.Memory } }
internals.core = { ...internals.core, venue_l3_apply() { throw new WebAssembly.RuntimeError('unreachable') } } as typeof internals.core
assert.throws(() => trapped.apply(false, [bid('1', 1, 2)]), /unreachable/)
assert.deepEqual(trapped.read(5), empty)
assert.equal(trapped.apply(false, [bid('1', 1, 2)]), false)
assert.equal(trapped.apply(true, start), true)
assert.deepEqual(other.read(5), { bids: [start[0]], asks: [start[1]] })

// 5. IDs and prices that never repeat do not grow either engine.
const steady = new WasmL3Book(module, 1_000), reference = new ReferenceL3Book(1_000)
const memory = () => (steady as unknown as typeof internals).core.memory.buffer.byteLength
let nextId = 2n ** 60n
const fresh = (side: Order['side'], price: number): Order => ({ id: String(nextId++), side, price, quantity: 1 })
const ladder = (middle: number) => Array.from({ length: 2_000 }, (_, i) => fresh(i % 2 ? 'ask' : 'bid', middle + (i % 2 ? 1 : -1) * (1 + (i >> 1))))
const both = (snapshot: boolean, rows: Order[]) => { for (const book of [steady, reference]) assert.equal(book.apply(snapshot, rows), true) }
both(true, ladder(5_000))
const drift = (from: number, count: number) => {
  for (let i = from; i < from + count; i++) both(false, [fresh('bid', 5_000 + i / 1e6), fresh('ask', 5_001 - i / 1e6)])
}
drift(1, 2_000)
for (let i = 0; i < 20; i++) both(true, ladder(6_000 + i))
steady.read(1_000)
const settled = memory()
both(true, ladder(5_000))
drift(2_001, 20_000)
for (let i = 0; i < 200; i++) both(true, ladder(6_000 + i))
assert.equal(memory(), settled)
assert.deepEqual(steady.read(Infinity), reference.read(Infinity))
assert.equal(steady.read(Infinity).bids.length, 1_000)
assert.equal((reference as unknown as { orders: Map<string, Order> }).orders.size, 2_000)

console.log(`L3 book parity passed: ${updates} random updates (${rejections} rejected, ${ties} with a shared best bid), contract cases, `
  + `trap recovery and bounded memory (${settled / 1024} KiB per book at capacity 1000).`)
