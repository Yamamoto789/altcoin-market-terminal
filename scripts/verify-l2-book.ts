// Both L2 engines must match a naive model exactly. Synthetic data only: this
// script never connects to a venue or opens the user database.
import assert from 'node:assert/strict'
import {
  createL2Book, MAX_L2_CAPACITY, MAX_L2_UPDATE_LEVELS, ReferenceL2Book, WasmL2Book, type L2Book, type Level,
} from '../server/compute/l2Book.ts'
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
const engines: ((capacity: number) => L2Book)[] = [
  capacity => new ReferenceL2Book(capacity), capacity => new WasmL2Book(module, capacity),
]
const empty = { bids: [], asks: [] }

// 1. Engine selection and limits.
assert.equal(withEngine('ts', () => createL2Book(5)).engine, 'ts')
for (const mode of ['auto', 'wasm', 'native']) assert.equal(withEngine(mode, () => createL2Book(5)).engine, 'rust-wasm')
assert.throws(() => new WasmL2Book(new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)), 5), /build:core/)
for (const create of engines) {
  for (const capacity of [0, -1, 1.5, NaN, Infinity, MAX_L2_CAPACITY + 1]) assert.throws(() => create(capacity), RangeError)
  create(MAX_L2_CAPACITY)
}

// 2. Contract cases, identical for both engines.
for (const create of engines) {
  const book = create(3)
  assert.deepEqual(book.read(5), empty)
  assert.equal(book.apply(false, [[1, 1]], [[2, 1]]), false, 'changes need a snapshot')
  assert.deepEqual(book.read(5), empty)

  const bids: Level[] = [[98, 3], [100, 1], [97, 4], [99, 2]], asks: Level[] = [[104, 7], [102, 5], [101, 4], [103, 6]]
  const input = structuredClone({ bids, asks })
  const full = { bids: [[100, 1], [99, 2], [98, 3]], asks: [[101, 4], [102, 5], [103, 6]] }
  assert.equal(book.apply(true, bids, asks), true)
  assert.deepEqual({ bids, asks }, input, 'inputs stay unchanged')
  assert.deepEqual(book.read(9), full)
  assert.equal(book.fullEdge('bids'), 98)
  assert.equal(book.fullEdge('asks'), 103)
  assert.deepEqual(book.read(Infinity), full)
  assert.deepEqual(book.read(1.9), { bids: [[100, 1]], asks: [[101, 4]] })
  for (const limit of [0, -1, NaN, -Infinity]) assert.deepEqual(book.read(limit), empty)
  const copy = book.read(3)
  copy.bids[0][1] = 999
  copy.asks.length = 0
  bids[1][1] = 999
  assert.deepEqual(book.read(3), full, 'callers cannot reach the state')

  assert.equal(book.apply(false, [], []), true)
  assert.deepEqual(book.read(3), full)
  // The last row for a price wins, unknown deletes are harmless, and truncation follows the whole update.
  assert.equal(book.apply(false, [[100.5, 1], [100.5, 2], [100, 0], [5, 0]], [[101, 0], [101, 9], [101, -0]]), true)
  assert.deepEqual(book.read(3), { bids: [[100.5, 2], [99, 2], [98, 3]], asks: [[102, 5], [103, 6]] })
  assert.equal(book.fullEdge('asks'), 0)
  assert.equal(book.apply(false, [], [[500, 1], [600, 1]]), true)
  assert.deepEqual(book.read(3).asks, [[102, 5], [103, 6], [500, 1]])
  // Adjacent doubles are different levels. Extreme values survive unchanged.
  assert.equal(book.apply(true, [[0.1 + 0.2, 1], [0.3, 2], [5e-324, 5e-324]], [[Number.MAX_VALUE, Number.MAX_VALUE]]), true)
  assert.deepEqual(book.read(3), { bids: [[0.1 + 0.2, 1], [0.3, 2], [5e-324, 5e-324]], asks: [[Number.MAX_VALUE, Number.MAX_VALUE]] })

  book.reset()
  assert.deepEqual(book.read(3), empty)
  assert.equal(book.apply(false, [[1, 1]], [[2, 1]]), false)

  const malformed = [[NaN, 1], [Infinity, 1], [-Infinity, 1], [0, 1], [-0, 1], [-5, 1], [5, NaN], [5, Infinity], [5, -1],
    [], [5], [5, null], [null, 5], ['5', 1], [5, '1'], [5n, 1], null, undefined] as unknown as Level[]
  const rejected: [boolean, Level[], Level[]][] = [
    ...malformed.flatMap((row): [boolean, Level[], Level[]][] => [
      // Rows that would be truncated or deleted still have to be well formed.
      [true, [[10, 1], [9, 1], [8, 1], row], [[11, 1]]], [true, [[10, 1]], [row, [11, 1]]], [false, [row], []], [false, [], [row]],
    ]),
    [true, [], []], [true, [[10, 1]], []], [true, [], [[11, 1]]], [true, [[10, 0]], [[11, 1]]],
    [true, [[10, 1]], [[10, 1]]], [true, [[11, 1]], [[10, 1]]], [false, [[11, 1]], []], [false, [], [[9.5, 1]]], [false, [[10, 0]], []],
    [false, Array.from({ length: MAX_L2_UPDATE_LEVELS }, (): Level => [1, 0]), [[1, 0]]],
  ]
  for (const [snapshot, badBids, badAsks] of rejected) {
    assert.equal(book.apply(true, [[10, 1]], [[11, 1]]), true)
    assert.equal(book.apply(snapshot, badBids, badAsks), false)
    assert.deepEqual(book.read(3), empty)
    assert.equal(book.apply(false, [[10, 1]], [[11, 1]]), false, 'a failure needs a new snapshot')
  }
  // The largest update that both engines accept.
  assert.equal(book.apply(true, Array.from({ length: MAX_L2_UPDATE_LEVELS - 1 }, (_, i): Level => [i + 1, 1]), [[1e6, 1]]), true)
  assert.deepEqual(book.read(3).bids, [3, 2, 1].map(i => [MAX_L2_UPDATE_LEVELS - 4 + i, 1]))
}

// 3. Random books against sets of prices that are rebuilt for every update.
let seed = 51423
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
const integer = (limit: number) => Math.floor(random() * limit)
let updates = 0, rejections = 0
for (const [capacity, rounds] of [[1, 3_000], [2, 3_000], [10, 6_000], [50, 4_000], [1_000, 600]]) {
  const books = engines.map(create => create(capacity))
  const tick = [0.1, 0.01, 1e-7, 2.5][integer(4)]
  let model = { bids: new Map<number, number>(), asks: new Map<number, number>() }
  let middle = 50_000
  for (let round = 0; round < rounds; round++) {
    const snapshot = !model.bids.size ? random() < 0.9 : random() < 0.01
    middle = Math.max(10_000, middle + integer(5) - 2)
    const side = (direction: 1 | -1) => Array.from({ length: snapshot ? 1 + integer(capacity * 1.5) : integer(12) }, (): Level => {
      // A few rows reach past the middle, so some updates cross or lock the book.
      const distance = random() < 0.002 ? -2 : random() < 0.6 ? 1 + integer(12) : 1 + integer(capacity * 2)
      return [(middle + direction * distance) * tick, random() < 0.3 && !snapshot ? 0 : integer(1e6) / 1e3]
    })
    const bids = side(-1), asks = side(1)
    if (!snapshot && model.bids.size) {
      // Moving through the book deletes the levels that were passed, as a venue would.
      for (const price of model.bids.keys()) if (price >= middle * tick) bids.unshift([price, 0])
      for (const price of model.asks.keys()) if (price <= middle * tick) asks.unshift([price, 0])
    }
    if (random() < 0.002) (random() < 0.5 ? bids : asks).push([middle * tick, [NaN, -1][integer(2)]])

    const levels = (current: Map<number, number>, rows: Level[], direction: 1 | -1) => {
      const next = new Map(snapshot ? [] : current)
      for (const [price, size] of rows) next.set(price, size)
      return [...next].filter(([, size]) => size !== 0).sort((a, b) => direction * (a[0] - b[0])).slice(0, capacity)
    }
    const next = { bids: levels(model.bids, bids, -1), asks: levels(model.asks, asks, 1) }
    const usable = (snapshot || model.bids.size > 0) && next.bids.length > 0 && next.asks.length > 0 && next.bids[0][0] < next.asks[0][0]
      && [...bids, ...asks].every(([, size]) => size >= 0)
    const expected = usable ? next : empty
    model = { bids: new Map(expected.bids), asks: new Map(expected.asks) }
    const limit = random() < 0.5 ? capacity : integer(capacity + 2)
    for (const book of books) {
      assert.equal(book.apply(snapshot, bids, asks), usable, `${book.engine} capacity ${capacity} round ${round}`)
      assert.deepEqual(book.read(limit), { bids: expected.bids.slice(0, limit), asks: expected.asks.slice(0, limit) },
        `${book.engine} capacity ${capacity} round ${round}`)
    }
    updates++
    if (!usable) rejections++
  }
}
assert(rejections > 100 && rejections < updates / 5, `${rejections} of ${updates}`)

// 4. A trap replaces the instance. Other books and later snapshots are unaffected.
const trapped = new WasmL2Book(module, 5), other = new WasmL2Book(module, 5)
for (const book of [trapped, other]) assert.equal(book.apply(true, [[1, 1]], [[2, 1]]), true)
const internals = trapped as unknown as { core: { memory: WebAssembly.Memory } }
internals.core = { ...internals.core, venue_l2_apply() { throw new WebAssembly.RuntimeError('unreachable') } } as typeof internals.core
assert.throws(() => trapped.apply(false, [[1, 2]], []), /unreachable/)
assert.deepEqual(trapped.read(5), empty)
assert.equal(trapped.apply(false, [[1, 2]], []), false)
assert.equal(trapped.apply(true, [[1, 2]], [[2, 1]]), true)
assert.deepEqual(other.read(5), { bids: [[1, 1]], asks: [[2, 1]] })

// 5. Prices that never repeat do not grow the instance.
const steady = new WasmL2Book(module, 1_000)
const memory = () => (steady as unknown as typeof internals).core.memory.buffer.byteLength
const ladder = (start: number, direction: 1 | -1) => Array.from({ length: 1_000 }, (_, i): Level => [start + direction * (i + 1), 1])
const shift = (start: number) => assert.equal(steady.apply(true, ladder(start, -1), ladder(start, 1)), true)
shift(5_000)
steady.read(1_000)
const drift = (from: number, count: number) => {
  for (let i = from; i < from + count; i++) assert.equal(steady.apply(false, [[5_000 + i / 1e6, 1]], [[5_001 - i / 1e6, 1]]), true)
}
drift(1, 2_000)
const settled = memory()
drift(2_001, 50_000)
for (let i = 0; i < 200; i++) shift(6_000 + i)
assert.equal(memory(), settled)
assert.equal(steady.read(Infinity).bids.length, 1_000)

console.log(`L2 book parity passed: ${updates} random updates (${rejections} rejected), contract cases, trap recovery and bounded memory `
  + `(${settled / 1024} KiB per book at capacity 1000).`)
