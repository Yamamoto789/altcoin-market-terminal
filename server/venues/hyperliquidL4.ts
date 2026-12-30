import type { Order } from '../compute/l3Book.ts'
import type { MboEvent } from './mboProtocol.ts'

// hyperliquid-dex/order_book_server /ws. Its per-coin channel only forwards
// blocks with activity. Heights must increase but need not be consecutive.
// Keep the full local book so deleting a visible order reveals the real tail.
const MAX_ORDERS = 250_000
const MAX_FRAME = 96 * 1024 * 1024
type Row = Record<string, unknown>
function object(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('L4_FORMAT')
  return value as Row
}

function id(value: unknown) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 0xffff_ffff_ffff_ffffn) return value
  throw Error('L4_ID')
}

function amount(value: unknown): number {
  if (typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value) || !Number.isFinite(+value) || +value <= 0) throw Error('L4_NUMBER')
  return +value
}
function side(value: unknown) {
  if (value === 'B') return 'bid'
  if (value === 'A') return 'ask'
  throw Error('L4_SIDE')
}

class Levels {
  private readonly prices = new Map<number, Order[]>()
  private sorted: number[] | null = null

  insert(order: Order, before?: string) {
    let queue = this.prices.get(order.price)
    if (!queue) {
      this.prices.set(order.price, queue = [])
      this.sorted = null
    }
    const index = before ? queue.findIndex(row => row.id === before) : queue.length
    if (index < 0) throw Error('L4_PRIORITY')
    queue.splice(index, 0, order)
  }

  remove(order: Order) {
    const queue = this.prices.get(order.price)!
    queue.splice(queue.indexOf(order), 1)
    if (!queue.length) {
      this.prices.delete(order.price)
      this.sorted = null
    }
  }

  window(sign: number) {
    this.sorted ??= Array.from(this.prices.keys()).sort((a, b) => sign * (a - b))
    const orders: Order[] = []
    for (const price of this.sorted) {
      for (const order of this.prices.get(price)!) {
        orders.push({ ...order })
        if (orders.length === 100) return orders
      }
    }
    return orders
  }
}

export class HyperliquidL4 {
  private readonly coin: string
  private orders = new Map<string, Order>()
  private levels = { bid: new Levels(), ask: new Levels() }
  private height = -1
  private time = 0
  constructor(coin: string) { this.coin = coin }

  subscribe() {
    return JSON.stringify({ method: 'subscribe', subscription: { type: 'l4Book', coin: this.coin } })
  }

  accept(raw: string): MboEvent | null {
    try { return this.decode(raw) }
    catch (error) {
      this.reset()
      throw error instanceof SyntaxError ? Error('L4_FORMAT') : error
    }
  }

  private reset() {
    this.orders.clear()
    this.levels = { bid: new Levels(), ask: new Levels() }
    this.height = -1
    this.time = 0
  }

  private add(order: Order, before?: string) {
    if (this.orders.size >= MAX_ORDERS || this.orders.has(order.id)) throw Error('L4_CAPACITY_OR_DUPLICATE')
    this.levels[order.side].insert(order, before)
    this.orders.set(order.id, order)
  }

  private decode(raw: string) {
    if (typeof raw !== 'string' || raw.length > MAX_FRAME) throw Error('L4_FORMAT')
    const msg = object(JSON.parse(raw, (key: string, value: unknown, ctx?: { source?: string }) =>
      (key === 'oid' || key === 'insertBefore') && typeof value === 'number' && !Number.isSafeInteger(value) ? ctx?.source : value))
    const data = object(msg.data)
    if (msg.channel === 'subscriptionResponse') {
      const sub = object(data.subscription)
      if (data.method !== 'subscribe' || sub.type !== 'l4Book' || sub.coin !== this.coin) throw Error('L4_IDENTITY')
      return null
    }
    if (msg.channel !== 'l4Book' || Object.keys(data).length !== 1) throw Error('L4_CHANNEL')
    const snapshot = Object.hasOwn(data, 'Snapshot')
    const block = object(snapshot ? data.Snapshot : data.Updates)
    const { height, time } = block
    if (typeof height !== 'number' || !Number.isSafeInteger(height) || height < 0
      || typeof time !== 'number' || !Number.isSafeInteger(time) || time <= 0) throw Error('L4_HEIGHT')
    if (snapshot) {
      if (block.coin !== this.coin || !Array.isArray(block.levels) || block.levels.length !== 2) throw Error('L4_SNAPSHOT')
      this.reset()
      for (const [i, group] of block.levels.entries()) {
        if (!Array.isArray(group) || !group.length) throw Error('L4_SNAPSHOT')
        for (const row of group) {
          const order = object(row)
          const direction = side(order.side)
          if (order.coin !== this.coin || direction !== (i ? 'ask' : 'bid') || order.isTrigger === true) throw Error('L4_IDENTITY')
          this.add({ id: id(order.oid), side: direction, price: amount(order.limitPx), quantity: amount(order.sz) })
        }
      }
    } else {
      if (this.height < 0 || height <= this.height || time < this.time) throw Error('L4_HEIGHT')
      if (block.coin !== undefined && block.coin !== this.coin) throw Error('L4_IDENTITY')
      this.apply(block)
    }
    this.height = height
    this.time = time
    if (!snapshot && Array.isArray(block.book_diffs) && !block.book_diffs.length) return null
    // A block is atomic. Do not expose transient crossings, insertions or
    // deletions as separately observed live states between blocks.
    const bids = this.levels.bid.window(-1), asks = this.levels.ask.window(1)
    if (!bids.length || !asks.length || bids[0].price >= asks[0].price) throw Error('L4_BOOK')
    return { snapshot: true, orders: bids.concat(asks), sequence: height }
  }

  private apply(block: Row) {
    if (!Array.isArray(block.order_statuses) || !Array.isArray(block.book_diffs)) throw Error('L4_FORMAT')
    const opened = new Map<string, Row>()
    for (const status of block.order_statuses) {
      const order = object(object(status).order)
      if (order.coin !== this.coin) throw Error('L4_IDENTITY')
      if ((status.status === 'open' && order.isTrigger === false && order.tif !== 'Ioc')
        || (status.status === 'triggered' && order.isTrigger === true)) opened.set(id(order.oid), order)
    }
    for (const value of block.book_diffs) {
      const diff = object(value)
      if (diff.coin !== this.coin) throw Error('L4_IDENTITY')
      const key = id(diff.oid), price = amount(diff.px), held = this.orders.get(key)
      const change = diff.raw_book_diff
      if (held && held.price !== price) throw Error('L4_PRICE')
      if (change === 'remove') {
        if (!held) throw Error('L4_UNKNOWN')
        this.levels[held.side].remove(held)
        this.orders.delete(key)
        continue
      }
      const edit = object(change)
      if (Object.keys(edit).length !== 1) throw Error('L4_FORMAT')
      if (edit.new) {
        const status = opened.get(key), entry = object(edit.new)
        if (!status || amount(status.limitPx) !== price) throw Error('L4_OPEN')
        opened.delete(key)
        this.add({ id: key, side: side(status.side), price, quantity: amount(entry.sz) },
          entry.insertBefore == null ? undefined : id(entry.insertBefore))
      } else {
        const update = object(edit.update)
        if (!held || held.quantity !== amount(update.origSz)) throw Error('L4_SIZE')
        held.quantity = amount(update.newSz)
      }
    }
  }
}
