import { venueModule } from './venueCore.ts'

/** One resting order. `id` is a decimal u64 without leading zeros. */
export type Order = { id: string; side: 'bid' | 'ask'; price: number; quantity: number }

// Same bounds as l3.rs.
/** Orders per side. */
export const MAX_L3_CAPACITY = 10_000
/** Orders of both sides in one update. */
export const MAX_L3_UPDATE_ORDERS = 1 << 16

/**
 * Individual orders of one instrument. The caller checks sequences and checksums
 * and requests a new snapshot whenever `apply` returns false.
 *
 * Orders at one price are listed in the order in which this book saw them, which
 * is deterministic but only an estimate of the venue queue. A snapshot counts as
 * arrivals in row order, and venues may rank orders by rules of their own.
 */
export interface L3Book {
  readonly engine: 'ts' | 'rust-wasm'
  /**
   * A snapshot replaces the book. Rows apply in sequence with absolute
   * quantities. Zero deletes by ID, whatever the price and side, and unknown IDs
   * are ignored. An order keeps its place when its quantity shrinks or stays
   * equal. It moves behind its price level when the quantity grows or the price or
   * side changes.
   *
   * After the whole update, each side keeps its best orders up to the capacity.
   * A dropped order returns as a new arrival if the feed sends it again. If a
   * full side shrinks, dropped orders stay missing, so the capacity should
   * exceed the depth of the feed.
   *
   * False means that no usable book is left: malformed rows, an empty side,
   * crossed or locked prices, or changes without a snapshot. Both sides are empty
   * then.
   */
  apply(snapshot: boolean, updates: Order[]): boolean
  /** Copies of the best orders per side, best first. */
  read(limit: number): { bids: Order[]; asks: Order[] }
  reset(): void
}

function checkCapacity(capacity: number): number {
  if (Number.isInteger(capacity) && capacity >= 1 && capacity <= MAX_L3_CAPACITY) return capacity
  throw new RangeError(`L3 capacity must be an integer from 1 to ${MAX_L3_CAPACITY}`)
}
const clampLimit = (limit: number, capacity: number) => Math.max(0, Math.min(capacity, Math.trunc(limit) || 0))

const MAX_ID = String(2n ** 64n - 1n)
/** Leading zeros are rejected, because they would not survive the round trip. */
const validId = (id: unknown): id is string => typeof id === 'string' && /^(?:0|[1-9]\d{0,19})$/.test(id)
  && (id.length < MAX_ID.length || id <= MAX_ID)
const validSide = (side: unknown) => side === 'bid' || side === 'ask'
/** Venues send deletions without a price. */
const valid = (order: Order) => validId(order?.id) && validSide(order.side) && Number.isFinite(order.price)
  && Number.isFinite(order.quantity) && order.quantity >= 0 && (order.price > 0 || (order.price === 0 && order.quantity === 0))

type Resting = Order & { arrival: number }
const bestFirst = {
  bid: (a: Resting, b: Resting) => b.price - a.price || a.arrival - b.arrival,
  ask: (a: Resting, b: Resting) => a.price - b.price || a.arrival - b.arrival,
}

/** TypeScript reference. Keep l3.rs in step with every rule here. */
export class ReferenceL3Book implements L3Book {
  readonly engine = 'ts'
  private readonly capacity: number
  private readonly orders = new Map<string, Resting>()
  private bids: Resting[] = []
  private asks: Resting[] = []
  private arrivals = 0

  constructor(capacity: number) { this.capacity = checkCapacity(capacity) }

  apply(snapshot: boolean, updates: Order[]): boolean {
    if (snapshot) this.reset()
    const applied = (snapshot || this.orders.size > 0) && updates.length <= MAX_L3_UPDATE_ORDERS && this.update(updates)
    if (!applied) this.reset()
    return applied
  }

  private update(updates: Order[]): boolean {
    const added: Resting[] = []
    for (const order of updates) {
      if (!valid(order)) return false
      const { id, side, price, quantity } = order
      const held = this.orders.get(id)
      if (quantity === 0) this.orders.delete(id)
      else if (held?.side === side && held.price === price && quantity <= held.quantity) held.quantity = quantity
      else {
        const resting = { id, side, price, quantity, arrival: this.arrivals++ }
        this.orders.set(id, resting)
        added.push(resting)
      }
    }
    this.bids = this.arrange('bid', this.bids, added)
    this.asks = this.arrange('ask', this.asks, added)
    return this.bids.length > 0 && this.asks.length > 0 && this.bids[0].price < this.asks[0].price
  }

  private arrange(side: Order['side'], held: Resting[], added: Resting[]): Resting[] {
    // Deleted and replaced orders are no longer the ones in the map.
    const next = [...held, ...added.filter(order => order.side === side)]
      .filter(order => this.orders.get(order.id) === order).sort(bestFirst[side])
    for (const dropped of next.splice(this.capacity)) this.orders.delete(dropped.id)
    return next
  }

  read(limit: number): { bids: Order[]; asks: Order[] } {
    const count = clampLimit(limit, this.capacity)
    const copy = (orders: Resting[]) => orders.slice(0, count)
      .map(({ id, side, price, quantity }): Order => ({ id, side, price, quantity }))
    return { bids: copy(this.bids), asks: copy(this.asks) }
  }

  reset(): void {
    this.orders.clear()
    this.bids = []
    this.asks = []
    this.arrivals = 0
  }
}

interface L3Exports {
  memory: WebAssembly.Memory
  abi_version(): number
  prepare(length: number): number
  venue_output(): number
  venue_l3_open(capacity: number): number
  venue_l3_apply(snapshot: number, orders: number): number
  venue_l3_read(limit: number): number
  venue_l3_reset(): void
}
const functions = ['abi_version', 'prepare', 'venue_output', 'venue_l3_open', 'venue_l3_apply', 'venue_l3_read', 'venue_l3_reset'] as const

/** Float64Array would turn null into zero, which deletes an order. */
const numeric = (value: unknown) => typeof value === 'number' ? value : NaN

/** The orders live in a Wasm instance of their own. This class only moves data. */
export class WasmL3Book implements L3Book {
  readonly engine = 'rust-wasm'
  private readonly module: WebAssembly.Module
  private readonly capacity: number
  private core: L3Exports

  constructor(module: WebAssembly.Module, capacity: number) {
    this.module = module
    this.capacity = checkCapacity(capacity)
    this.core = this.open()
  }

  private open(): L3Exports {
    const core = new WebAssembly.Instance(this.module).exports as unknown as L3Exports
    if (!(core.memory instanceof WebAssembly.Memory) || functions.some(name => typeof core[name] !== 'function')
      || core.abi_version() !== 1) throw new Error('Incompatible market-core L3 ABI. Run npm run build:core')
    if (!core.venue_l3_open(this.capacity)) throw new Error('Cannot open L3 book')
    return core
  }

  private run<T>(action: (core: L3Exports) => T): T {
    try {
      return action(this.core)
    } catch (error) {
      // A trap leaves borrowed state behind. The replacement starts empty.
      this.core = this.open()
      throw error
    }
  }

  apply(snapshot: boolean, updates: Order[]): boolean {
    const count = updates.length
    if (count > MAX_L3_UPDATE_ORDERS) { this.reset(); return false }
    return this.run(core => {
      const pointer = core.prepare(Math.max(1, 4 * count))
      if (!pointer) throw new RangeError('L3 update exceeds Wasm buffer limit')
      const batch = new Float64Array(core.memory.buffer, pointer, 4 * count)
      // The same words. An ID above 2^53 only survives as an integer.
      const ids = new BigUint64Array(core.memory.buffer, pointer, 4 * count)
      let offset = 0
      for (const order of updates) {
        const known = validId(order?.id) && validSide(order.side)
        ids[offset] = known ? BigInt(order.id) : 0n
        batch[offset + 1] = known ? Number(order.side === 'ask') : NaN
        batch[offset + 2] = numeric(order?.price)
        batch[offset + 3] = numeric(order?.quantity)
        offset += 4
      }
      return core.venue_l3_apply(Number(snapshot), count) !== 0
    })
  }

  read(limit: number): { bids: Order[]; asks: Order[] } {
    return this.run(core => {
      const length = core.venue_l3_read(clampLimit(limit, this.capacity))
      const pointer = core.venue_output()
      const values = new Float64Array(core.memory.buffer, pointer, length)
      const ids = new BigUint64Array(core.memory.buffer, pointer, length)
      const orders = (side: Order['side'], start: number, end: number) => {
        const rows: Order[] = []
        for (let i = start; i < end; i += 3) rows.push({ id: String(ids[i]), side, price: values[i + 1], quantity: values[i + 2] })
        return rows
      }
      const asksStart = 1 + 3 * values[0]
      return { bids: orders('bid', 1, asksStart), asks: orders('ask', asksStart, length) }
    })
  }

  reset(): void { this.run(core => core.venue_l3_reset()) }
}

/** One book per instrument, on the engine selected by AMT_COMPUTE_ENGINE. */
export function createL3Book(capacity: number): L3Book {
  const module = venueModule()
  return module ? new WasmL3Book(module, capacity) : new ReferenceL3Book(capacity)
}
