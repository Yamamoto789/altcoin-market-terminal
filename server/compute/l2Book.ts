import { venueModule } from './venueCore.ts'

/** Price and absolute size. */
export type Level = [number, number]

// Same bounds as l2.rs.
export const MAX_L2_CAPACITY = 10_000
/** Both sides of one update together. */
export const MAX_L2_UPDATE_LEVELS = 1 << 16

/**
 * Price levels of one instrument. The caller checks sequences and checksums and
 * requests a new snapshot whenever `apply` returns false.
 */
export interface L2Book {
  readonly engine: 'ts' | 'rust-wasm'
  /**
   * A snapshot replaces the book. Other updates carry absolute sizes, where zero
   * deletes and the last row for a price wins. Each side keeps its best levels up
   * to the capacity. False means that no usable book is left: malformed rows, an
   * empty side, crossed or locked prices, or changes without a snapshot. Both
   * sides are empty then.
   */
  apply(snapshot: boolean, bids: Level[], asks: Level[]): boolean
  /** Worst retained price for a full side. Zero when below capacity. */
  fullEdge(side: 'bids' | 'asks'): number
  /** Copies of the best levels per side, best first. */
  read(limit: number): { bids: Level[]; asks: Level[] }
  reset(): void
}

function checkCapacity(capacity: number): number {
  if (Number.isInteger(capacity) && capacity >= 1 && capacity <= MAX_L2_CAPACITY) return capacity
  throw new RangeError(`L2 capacity must be an integer from 1 to ${MAX_L2_CAPACITY}`)
}
const clampLimit = (limit: number, capacity: number) => Math.max(0, Math.min(capacity, Math.trunc(limit) || 0))

const descending = (a: Level, b: Level) => b[0] - a[0]
const ascending = (a: Level, b: Level) => a[0] - b[0]
const valid = (level: Level) => Number.isFinite(level?.[0]) && level[0] > 0 && Number.isFinite(level[1]) && level[1] >= 0

/** Both inputs stay unchanged. `side` is sorted and has unique prices. */
function merge(side: Level[], update: Level[], capacity: number, order: typeof ascending): Level[] {
  if (!update.length) return side
  const merged: Level[] = []
  let next = 0
  for (const row of [...new Map(update)].sort(order)) {
    while (next < side.length && order(side[next], row) < 0) merged.push(side[next++])
    if (side[next]?.[0] === row[0]) next++
    if (row[1] > 0) merged.push(row)
    if (merged.length >= capacity) break
  }
  while (next < side.length && merged.length < capacity) merged.push(side[next++])
  return merged.slice(0, capacity)
}

/** TypeScript reference. Keep l2.rs in step with every rule here. */
export class ReferenceL2Book implements L2Book {
  readonly engine = 'ts'
  private readonly capacity: number
  private bids: Level[] = []
  private asks: Level[] = []

  constructor(capacity: number) { this.capacity = checkCapacity(capacity) }

  apply(snapshot: boolean, bids: Level[], asks: Level[]): boolean {
    const usable = (snapshot || this.bids.length > 0) && bids.length + asks.length <= MAX_L2_UPDATE_LEVELS
      && bids.every(valid) && asks.every(valid)
    const nextBids = usable ? merge(snapshot ? [] : this.bids, bids, this.capacity, descending) : []
    const nextAsks = usable ? merge(snapshot ? [] : this.asks, asks, this.capacity, ascending) : []
    const applied = nextBids.length > 0 && nextAsks.length > 0 && nextBids[0][0] < nextAsks[0][0]
    this.bids = applied ? nextBids : []
    this.asks = applied ? nextAsks : []
    return applied
  }

  read(limit: number): { bids: Level[]; asks: Level[] } {
    const count = clampLimit(limit, this.capacity)
    const copy = (side: Level[]) => side.slice(0, count).map(([price, size]): Level => [price, size])
    return { bids: copy(this.bids), asks: copy(this.asks) }
  }

  fullEdge(side: 'bids' | 'asks') {
    return this[side].length === this.capacity ? this[side][this.capacity - 1][0] : 0
  }

  reset(): void {
    this.bids = []
    this.asks = []
  }
}

interface L2Exports {
  memory: WebAssembly.Memory
  abi_version(): number
  prepare(length: number): number
  venue_output(): number
  venue_l2_open(capacity: number): number
  venue_l2_apply(snapshot: number, bids: number, asks: number): number
  venue_l2_read(limit: number): number
  venue_l2_edge(ask: number): number
  venue_l2_reset(): void
}
const functions = ['abi_version', 'prepare', 'venue_output', 'venue_l2_open', 'venue_l2_apply', 'venue_l2_read', 'venue_l2_edge', 'venue_l2_reset'] as const

/** Float64Array would turn null into zero, which deletes a level. */
const numeric = (value: unknown) => typeof value === 'number' ? value : NaN

/** The levels live in a Wasm instance of their own. This class only moves data. */
export class WasmL2Book implements L2Book {
  readonly engine = 'rust-wasm'
  private readonly module: WebAssembly.Module
  private readonly capacity: number
  private core: L2Exports

  constructor(module: WebAssembly.Module, capacity: number) {
    this.module = module
    this.capacity = checkCapacity(capacity)
    this.core = this.open()
  }

  private open(): L2Exports {
    const core = new WebAssembly.Instance(this.module).exports as unknown as L2Exports
    if (!(core.memory instanceof WebAssembly.Memory) || functions.some(name => typeof core[name] !== 'function')
      || core.abi_version() !== 1) throw new Error('Incompatible market-core L2 ABI. Run npm run build:core')
    if (!core.venue_l2_open(this.capacity)) throw new Error('Cannot open L2 book')
    return core
  }

  private run<T>(action: (core: L2Exports) => T): T {
    try {
      return action(this.core)
    } catch (error) {
      // A trap leaves borrowed state behind. The replacement starts empty.
      this.core = this.open()
      throw error
    }
  }

  apply(snapshot: boolean, bids: Level[], asks: Level[]): boolean {
    const count = bids.length + asks.length
    if (count > MAX_L2_UPDATE_LEVELS) { this.reset(); return false }
    return this.run(core => {
      const pointer = core.prepare(Math.max(1, 2 * count))
      if (!pointer) throw new RangeError('L2 update exceeds Wasm buffer limit')
      const batch = new Float64Array(core.memory.buffer, pointer, 2 * count)
      let offset = 0
      for (const side of [bids, asks]) {
        for (const level of side) {
          batch[offset++] = numeric(level?.[0])
          batch[offset++] = numeric(level?.[1])
        }
      }
      return core.venue_l2_apply(Number(snapshot), bids.length, asks.length) !== 0
    })
  }

  read(limit: number): { bids: Level[]; asks: Level[] } {
    return this.run(core => {
      const length = core.venue_l2_read(clampLimit(limit, this.capacity))
      const values = new Float64Array(core.memory.buffer, core.venue_output(), length)
      const levels = (start: number, end: number) => {
        const side: Level[] = []
        for (let i = start; i < end; i += 2) side.push([values[i], values[i + 1]])
        return side
      }
      const asksStart = 1 + 2 * values[0]
      return { bids: levels(1, asksStart), asks: levels(asksStart, length) }
    })
  }

  fullEdge(side: 'bids' | 'asks') { return this.run(core => core.venue_l2_edge(Number(side === 'asks'))) }

  reset(): void { this.run(core => core.venue_l2_reset()) }
}

/** One book per instrument, on the engine selected by AMT_COMPUTE_ENGINE. */
export function createL2Book(capacity: number): L2Book {
  const module = venueModule()
  return module ? new WasmL2Book(module, capacity) : new ReferenceL2Book(capacity)
}
