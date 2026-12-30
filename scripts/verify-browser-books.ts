import assert from 'node:assert/strict'
import { BookArchive } from '../src/data/book-archive.ts'
import { bookSpread } from '../src/design/format.ts'
import type { Order } from '../server/compute/l3Book.ts'

assert.equal(bookSpread(97341.2, 97341.1), '0.1')
assert.equal(bookSpread(0.00000021, 0.00000020), '0.00000001')
const tape = new BookArchive('L3', () => {})
const market = 'tBTCUSD'
const ask: Order = { id: '18446744073709551615', side: 'ask', price: 11, quantity: 1 }
const bid: Order = { id: '1', side: 'bid', price: 10, quantity: 1 }
const read = () => ({ bids: [bid], asks: [ask] })
for (let i = 1; i <= 310; i++) {
  bid.quantity = i
  const orders = i === 1 ? [bid, ask] : [bid]
  tape.recordOrder(market, Math.floor(i / 2), i, { snapshot: i === 1, orders: structuredClone(orders) },
    () => structuredClone(read()))
}
tape.flush()
tape.finishInterruptedSession()
tape.finishInterruptedSession()
const end = 311
assert.equal(tape.ranges()[0].lastId, end)
const frames = tape.page(market, { end, before: 161 })
assert.equal(frames.length, 64)
assert.equal(frames[0].id, 97)
assert.deepEqual(frames, tape.page(market, { end, after: 96 }))
for (const f of frames) {
  assert('orders' in f)
  assert.equal(f.orders?.bids[0].quantity, f.id)
  assert.deepEqual(f.orders?.asks, [ask])
}
assert.equal(tape.page(market, { end, at: 64 })[0].id, 129)
assert.equal(tape.page(market, { end: 128, at: 64 })[0].id, 128)
assert.deepEqual(tape.page(market, { end, after: 310 }), [
  { at: 155, id: end, kind: 'gap', sequence: 310, orders: null, change: null },
])

// Evict whole blocks, including their persisted keys. The oldest retained
// update must be playable without consulting an evicted checkpoint.
let bytes = 0
const sizes = new Map<number, number>()
const rolling = new BookArchive('L3', (block, removed) => {
  sizes.set(block.firstId, block.json.length)
  bytes += block.json.length
  for (const id of removed) { bytes -= sizes.get(id)!; sizes.delete(id) }
})
const bids = Array.from({ length: 512 }, (_, i) => ({ ...bid, id: String(i + 1) }))
for (let i = 1; i <= 400; i++) {
  rolling.recordOrder(market, i, i, { snapshot: i === 1, orders: [bid] }, () => ({ bids, asks: [ask] }))
  rolling.flush()
}
const [range] = rolling.ranges()
assert(bytes <= 8 * 1024 * 1024 && range.firstId > 1)
assert.equal(range.firstId, Math.min(...sizes.keys()))
assert.throws(() => rolling.page(market, { end: 400, after: 1 }), /Expired/)
const first = rolling.page(market, { end: 400 })[0]
assert('orders' in first && first.orders?.bids.length === 100)
console.log('Browser archive checkpoints, paging, gaps, eviction and spread precision passed')
