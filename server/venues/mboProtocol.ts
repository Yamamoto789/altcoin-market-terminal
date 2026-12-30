import type { Order } from '../compute/l3Book.ts'

// Decoder for the local market-by-order (MBO) bridge, a JSON WebSocket contract
// of this project. The public depth of Binance USD-M, OKX swaps and Bybit linear
// is aggregated by price and has no order IDs. These frames therefore only come
// from an order-level provider that the operator is authorized to use. Nothing
// here derives orders from depth or trades.
//
//   send     {op:'subscribe',channel:'mbo',venue,symbol}
//   receive  {channel:'mbo',venue,symbol,type,sequence,orders:[{id,side,price,quantity}]}
//
// snapshot   Replaces all orders and sets the sequence. 1 to 512 orders per side
//            with unique IDs. Rows at one price are listed in queue order.
// update     Exactly one order at sequence + 1. A positive quantity is absolute
//            and inserts or modifies. Quantity 0 with price 0 deletes a known ID.
//            An order never changes its side.
// heartbeat  Repeats the current sequence and has no orders field.
//
// Other fields are errors. IDs are decimal u64 strings from 1 without leading zeros.
// The book rejects crossed prices and an emptied side, not this decoder.

export type MboVenue = 'BINANCE' | 'OKX' | 'BYBIT'
export type MboEvent = { snapshot: boolean; orders: Order[]; sequence: number }

/** Orders per side. The book needs at least this capacity, or it drops orders silently. */
const MAX_ORDERS = 512
/** A full snapshot takes less than 160 KiB. */
const MAX_FRAME = 256 * 1024
const MAX_ID = String(2n ** 64n - 1n)

const validId = (id: unknown): id is string => typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id)
  && (id.length < MAX_ID.length || id <= MAX_ID)

/** The fields of an object with exactly these keys. */
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== keys.length
    || !keys.every(key => Object.hasOwn(value, key))) throw new Error('MBO_FORMAT')
  return value as Record<string, unknown>
}

function decodeOrder(row: unknown): Order {
  const { id, side, price, quantity } = exact(row, ['id', 'side', 'price', 'quantity'])
  if (!validId(id) || (side !== 'bid' && side !== 'ask') || typeof price !== 'number' || typeof quantity !== 'number'
    || !Number.isFinite(price) || !Number.isFinite(quantity)) throw new Error('MBO_ORDER')
  if (price === 0 && quantity === 0) return { id, side, price: 0, quantity: 0 }
  if (price <= 0 || quantity <= 0) throw new Error('MBO_ORDER')
  return { id, side, price, quantity }
}

/** State of one connection. Create a new instance after a reconnect. */
export class MboProtocol {
  readonly venue: MboVenue
  readonly symbol: string
  private readonly sides = new Map<string, Order['side']>()
  private readonly counts = { bid: 0, ask: 0 }
  /** Null until a snapshot arrives. */
  private sequence: number | null = null

  constructor(venue: MboVenue, symbol: string) {
    this.venue = venue
    this.symbol = symbol
  }

  subscribe(): string {
    return JSON.stringify({ op: 'subscribe', channel: 'mbo', venue: this.venue, symbol: this.symbol })
  }

  /** Null for a heartbeat. Throws on an invalid frame, and only a snapshot is accepted after that. */
  accept(raw: string): MboEvent | null {
    try {
      return this.decode(raw)
    } catch (error) {
      this.reset()
      // Parser errors quote the frame.
      throw error instanceof SyntaxError ? new Error('MBO_FORMAT') : error
    }
  }

  private reset(): void {
    this.sides.clear()
    this.counts.bid = this.counts.ask = 0
    this.sequence = null
  }

  private decode(raw: string): MboEvent | null {
    if (typeof raw !== 'string' || raw.length > MAX_FRAME) throw new Error('MBO_FORMAT')
    const message: unknown = JSON.parse(raw)
    const heartbeat = (message as { type?: unknown } | null)?.type === 'heartbeat'
    const { channel, venue, symbol, type, sequence, orders } = exact(message,
      ['channel', 'venue', 'symbol', 'type', 'sequence', ...heartbeat ? [] : ['orders']])
    if (channel !== 'mbo') throw new Error('MBO_FORMAT')
    if (venue !== this.venue || symbol !== this.symbol) throw new Error('MBO_IDENTITY')
    if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence < 0) throw new Error('MBO_SEQUENCE')
    if (type === 'snapshot') return this.snapshot(sequence, orders)
    if (type !== 'update' && !heartbeat) throw new Error('MBO_FORMAT')
    if (this.sequence === null) throw new Error('MBO_NO_SNAPSHOT')
    if (sequence !== this.sequence + (heartbeat ? 0 : 1)) throw new Error('MBO_SEQUENCE')
    return heartbeat ? null : this.update(sequence, orders)
  }

  private snapshot(sequence: number, rows: unknown): MboEvent {
    if (!Array.isArray(rows) || rows.length > 2 * MAX_ORDERS) throw new Error('MBO_SNAPSHOT')
    this.reset()
    const orders = rows.map(decodeOrder)
    for (const { id, side, quantity } of orders) {
      if (quantity === 0 || this.sides.has(id)) throw new Error('MBO_SNAPSHOT')
      this.add(id, side)
    }
    if (!this.counts.bid || !this.counts.ask) throw new Error('MBO_SNAPSHOT')
    this.sequence = sequence
    return { snapshot: true, orders, sequence }
  }

  private update(sequence: number, rows: unknown): MboEvent {
    if (!Array.isArray(rows) || rows.length !== 1) throw new Error('MBO_FORMAT')
    const order = decodeOrder(rows[0])
    const held = this.sides.get(order.id)
    if (held !== undefined && held !== order.side) throw new Error('MBO_SIDE')
    if (order.quantity === 0) {
      if (held === undefined) throw new Error('MBO_UNKNOWN_ORDER')
      this.sides.delete(order.id)
      this.counts[held]--
    } else if (held === undefined) this.add(order.id, order.side)
    this.sequence = sequence
    return { snapshot: false, orders: [order], sequence }
  }

  private add(id: string, side: Order['side']): void {
    if (this.counts[side] === MAX_ORDERS) throw new Error('MBO_CAPACITY')
    this.sides.set(id, side)
    this.counts[side]++
  }
}
