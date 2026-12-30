import { crc32 } from '#book-runtime'
import { createL3Book, type Order } from '../compute/l3Book.ts'
import type { OrderRecorder } from '../storage/orderArchive.ts'
import { decoderFor, type OrderSource } from './orderSources.ts'
import { browserWebSocketFactory, type WebSocketFactory, type WebSocketLike } from './streamTypes.ts'

const FLAGS = 65536 | 131072 // SEQ_ALL and CHECKSUM
const TIMEOUT = 30_000
const SIZE = 100

export function l3Symbols(env = process.env) {
  if (env.VENUE_L3_ENABLED === 'false') return []
  const symbols = (env.BITFINEX_L3_SYMBOLS ?? 'tBTCF0:USTF0').split(',').map(s => s.trim())
  return [...new Set(symbols.filter(s => /^t[A-Z0-9]{2,15}(:[A-Z0-9]{2,15})?$/.test(s)))].slice(0, 4)
}

// R0 checksum uses numeric ID order for price ties, independently of the
// order in which the local book saw those IDs.
export function rawChecksum({ bids, asks }: { bids: Order[]; asks: Order[] }) {
  const sorted = (rows: Order[], sign: number) => rows.slice().sort((a, b) =>
    sign * (a.price - b.price) || a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const buy = sorted(bids, -1), sell = sorted(asks, 1)
  const fields: (string | number)[] = []
  for (let i = 0; i < 25; i++) {
    if (buy[i]) fields.push(buy[i].id, buy[i].quantity)
    if (sell[i]) fields.push(sell[i].id, -sell[i].quantity)
  }
  return crc32(fields.join(':')) | 0
}

function decodeOrder(row: unknown): Order {
  if (!Array.isArray(row)) throw Error()
  const [id, price, amount] = row
  if (!(typeof id === 'string' && /^[1-9]\d{0,19}$/.test(id) || Number.isSafeInteger(id) && id > 0)
    || !Number.isFinite(price) || price < 0 || !Number.isFinite(amount) || !amount) throw Error()
  return { id: String(id), side: amount > 0 ? 'bid' : 'ask', price, quantity: price === 0 ? 0 : Math.abs(amount) }
}

// Each symbol has a separate sequence space, decoder, connection and archive key.
export class RawOrderStream {
  readonly symbol: string
  private readonly external?: OrderSource
  private decoder?: ReturnType<typeof decoderFor>
  private readonly book = createL3Book(512)
  private readonly factory: WebSocketFactory
  private readonly record?: OrderRecorder
  private readonly now: () => number
  private socket: WebSocketLike | null = null
  private timer?: ReturnType<typeof setInterval>
  private retry?: ReturnType<typeof setTimeout>
  private configured = false
  private channel = 0
  private early: unknown[][] = []
  private earlySize = 0
  private seq = 0
  private attempt = 0
  private resets = 0
  private lastFrame = 0
  private updatedAt = 0
  private checks = 0
  private error: string | null = null

  constructor(symbol: string, factory = browserWebSocketFactory, now = Date.now, record?: OrderRecorder, external?: OrderSource) {
    this.external = external
    this.record = record
    this.symbol = external?.id ?? symbol
    this.factory = factory
    this.now = now
  }

  get available() { return !this.external?.unavailable }

  start() {
    if (this.timer || !this.available) return
    this.timer = setInterval(() => {
      if (this.socket && this.now() - this.lastFrame >= TIMEOUT) this.fail('TIMEOUT')
    }, 1000)
    this.connect()
  }

  stop() {
    clearInterval(this.timer)
    this.timer = undefined
    clearTimeout(this.retry)
    this.detach()
  }

  // Capture exactly the revisions accepted by this connection. A checkpoint
  // must include the hidden tail as later deletes can expose those orders.
  private capture(at: number, update: Parameters<OrderRecorder>[3]) {
    try { this.record?.(this.symbol, at, this.seq, update, () => this.book.read(512)) }
    catch { /* Recorder faults must never reset or block the live book. */ }
  }

  private detach() {
    if (this.updatedAt) this.capture(Math.min(this.now(), this.lastFrame + TIMEOUT), null)
    const old = this.socket
    this.socket = null
    this.decoder = undefined
    this.channel = this.updatedAt = this.seq = this.checks = 0
    this.configured = false
    this.early = []
    this.earlySize = 0
    this.book.reset()
    try { old?.close(1000, 'reset') } catch { /* already closed */ }
  }

  private fail(error: string) {
    this.detach()
    this.error = error
    this.resets++
    this.retry = setTimeout(() => this.connect(), Math.min(60_000, 2000 * 2 ** Math.min(this.attempt++, 5)))
  }

  private connect() {
    this.lastFrame = this.now()
    let socket: WebSocketLike
    try {
      if (this.external) {
        if (!this.external.url) return
        this.decoder = decoderFor(this.external)
      }
      socket = this.socket = this.factory(this.external?.url ?? 'wss://api-pub.bitfinex.com/ws/2')
    }
    catch { this.fail('CONNECT'); return }
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return
      try { socket.send(this.decoder?.subscribe() ?? JSON.stringify({ event: 'conf', flags: FLAGS })) }
      catch { this.fail('CONFIG') }
    })
    socket.addEventListener('message', ({ data }) => {
      if (this.socket !== socket) return
      try {
        const error = this.decoder ? this.acceptExternal(data, this.decoder) : this.accept(data)
        if (error) this.fail(error)
      } catch { this.fail('INVALID_FRAME') }
    })
    for (const event of ['close', 'error'] as const) socket.addEventListener(event, () => {
      if (this.socket === socket) this.fail('SOCKET')
    })
  }

  private acceptExternal(data: unknown, decoder: ReturnType<typeof decoderFor>) {
    if (typeof data !== 'string') return 'INVALID_FRAME'
    try {
      const event = decoder.accept(data)
      if (event) {
        if (!this.book.apply(event.snapshot, event.orders)) return 'ORDER'
        this.seq = event.sequence
        this.updatedAt = this.now()
        this.capture(this.updatedAt, event)
        this.error = null
        this.attempt = 0
      }
      if (this.updatedAt) this.lastFrame = this.now()
    } catch (error) {
      // Never return provider diagnostics, WebSocket URLs or raw order data.
      return error instanceof Error && /^(MBO|L4)_[A-Z_]+$/.test(error.message) ? error.message : 'INVALID_FRAME'
    }
  }

  private accept(data: unknown) {
    if (typeof data !== 'string' || data.length > 128 * 1024) return 'INVALID_FRAME'
    // Node 26 JSON reviver exposes the original digits before IEEE-754 rounding.
    const msg = JSON.parse(data, (key: string, value: unknown, ctx?: { source?: string }) =>
      key === '0' && typeof value === 'number' && !Number.isSafeInteger(value) ? ctx?.source : value)
    if (!Array.isArray(msg)) {
      if (msg.event === 'info' && msg.version === 2 && msg.platform?.status === 1 && !msg.code) return
      if (msg.event === 'conf' && !this.configured && msg.status === 'OK' && msg.flags === FLAGS) {
        this.configured = true
        this.socket!.send(JSON.stringify({ event: 'subscribe', channel: 'book', symbol: this.symbol, prec: 'R0', freq: 'F0', len: String(SIZE) }))
        return
      }
      if (msg.event !== 'subscribed' || !this.configured || this.channel || msg.channel !== 'book'
        || msg.symbol !== this.symbol || msg.prec !== 'R0' || msg.freq !== 'F0' || Number(msg.len) !== SIZE
        || !Number.isSafeInteger(msg.chanId) || msg.chanId <= 0) return 'SUBSCRIPTION'
      this.channel = msg.chanId
      const pending = this.early
      this.early = []
      this.earlySize = 0
      if (pending.some(frame => frame[0] !== this.channel)) return 'CHANNEL'
      for (const frame of pending) {
        const error = this.acceptFrame(frame)
        if (error) return error
      }
      return
    }
    // The first R0 snapshot can beat the subscribed event. Never infer the
    // instrument from its channel number. Only release after the matching ACK.
    if (!this.channel && this.configured) {
      this.earlySize += data.length
      if (this.early.length >= 64 || this.earlySize > 256 * 1024) return 'SUBSCRIPTION_OVERFLOW'
      this.early.push(msg)
      return
    }
    return this.acceptFrame(msg)
  }

  private acceptFrame(msg: unknown[]) {
    const [channel, body] = msg
    if (!this.channel || channel !== this.channel) return 'CHANNEL'
    const seq = msg.at(-1)
    if (!Number.isSafeInteger(seq) || seq !== this.seq + 1) return 'SEQUENCE'
    this.seq = seq
    if (body === 'cs') {
      if (msg.length !== 4 || !this.updatedAt || rawChecksum(this.book.read(512)) !== msg[2]) return 'CHECKSUM'
      this.checks++
    } else if (body !== 'hb') {
      if (!Array.isArray(body) || msg.length !== 3) return 'FORMAT'
      const snapshot = Array.isArray(body[0])
      const changes = snapshot ? body.map(decodeOrder) : [decodeOrder(body)]
      if (snapshot && (changes.length > 2 * SIZE || changes.some(order => !order.quantity)
        || new Set(changes.map(order => order.id)).size !== changes.length)) return 'INVALID_SNAPSHOT'
      if (!this.book.apply(snapshot, changes)) return 'ORDER'
      this.updatedAt = this.now()
      this.capture(this.updatedAt, { snapshot, orders: changes })
      this.error = null
      if (seq >= 10) this.attempt = 0
    }
    if (this.updatedAt) this.lastFrame = this.now()
  }

  status() {
    const live = !!this.updatedAt && this.now() - this.lastFrame < TIMEOUT
    return { venue: this.external?.venue ?? 'BITFINEX', symbol: this.symbol, market: this.external?.market ?? this.symbol,
      source: this.external?.source ?? 'R0' as const, engine: this.book.engine, sequence: this.updatedAt ? this.seq : null,
      state: !this.socket ? 'DISCONNECTED' : live ? 'LIVE' : this.updatedAt ? 'STALE' : 'SYNCING',
      updatedAt: this.updatedAt || null, expiresAt: this.lastFrame + TIMEOUT, checks: this.checks,
      resets: this.resets, error: this.external?.unavailable ?? this.error }
  }

  snapshot() {
    const status = this.status()
    return { ...status, orders: status.state === 'LIVE' ? this.book.read(SIZE) : null }
  }
}
