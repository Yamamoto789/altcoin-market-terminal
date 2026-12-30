import { createL2Book, type Level } from '../compute/l2Book.ts'
import { depthSubscriptions, depthUpdates, type DepthUpdate } from './l2Protocol.ts'
import type { NormalizedDepth, NormalizedInstrument, VenueAdapter } from './types.ts'
import type { ResilientStreamConfig } from './resilientStream.ts'
import type { VenueStreamProtocol, WebSocketFactory, WebSocketLike } from './streamTypes.ts'

const capacity = { BINANCE: 1000, OKX: 400, BYBIT: 50, HYPERLIQUID: 20 }
const MAX_PENDING = 256
const MAX_LEVELS = 65_536

// A price removed by index refers to the old sorted side, before any changes.
function withDeletes(side: Level[], removals: number[], changes: Level[]): Level[] {
  const edits = new Map<number, number>()
  for (const index of removals) {
    if (!side[index] || edits.has(side[index][0])) throw new Error('Invalid L2 removal index')
    edits.set(side[index][0], 0)
  }
  for (const [price, quantity] of changes) edits.set(price, quantity)
  return Array.from(edits)
}

export type DepthRecorder = (instrument: NormalizedInstrument, at: number, depth: NormalizedDepth | null) => void

class InstrumentBook {
  private readonly record?: DepthRecorder
  private readonly staleMs: number
  private recording = false
  private expiresAt = 0
  readonly core: ReturnType<typeof createL2Book>
  readonly instrument: NormalizedInstrument
  readonly limit: number
  private sequence: number | null = null
  private cross = 0
  private bidFloor = 0
  private askCeiling = Infinity
  private visible: NormalizedDepth | null = null
  private ahead: NormalizedDepth[] = []
  private pending: DepthUpdate[] = []
  private pendingLevels = 0
  private seeding = false
  private bridged = false
  updatedAt = 0
  applied = 0

  constructor(instrument: NormalizedInstrument, limit: number, staleMs: number, record?: DepthRecorder) {
    this.record = record
    this.staleMs = staleMs
    this.instrument = instrument
    this.limit = Math.min(limit, capacity[instrument.venue])
    this.core = createL2Book(capacity[instrument.venue])
  }

  private publish(depth: NormalizedDepth | null, at: number) {
    if (depth && at - depth.knownAt > this.staleMs) depth = null
    this.visible = depth
    if (!this.record) return
    const expired = this.recording && at > this.expiresAt
    try {
      if (expired) this.record(this.instrument, this.expiresAt + 1, null)
      if (depth || (this.recording && !expired)) this.record(this.instrument, at, depth)
    } catch { /* Optional storage cannot invalidate the exchange stream. */ }
    this.recording = !!depth
    this.expiresAt = depth ? depth.knownAt + this.staleMs : 0
  }

  reset(now: number) {
    this.advance(now)
    this.publish(null, now)
    this.core.reset()
    this.sequence = this.visible = null
    this.ahead = []
    this.pending = []
    this.pendingLevels = this.updatedAt = this.cross = this.bidFloor = 0
    this.askCeiling = Infinity
    this.seeding = this.bridged = false
  }

  // Buffer the first diff BEFORE starting the HTTP request. Never publish a
  // REST seed until a matching diff bridges its lastUpdateId.
  push(update: DepthUpdate, now: number): boolean {
    if (this.instrument.venue === 'BINANCE' && this.sequence === null) {
      this.pendingLevels += update.bids.length + update.asks.length
      if (this.pending.length >= MAX_PENDING || this.pendingLevels > MAX_LEVELS) throw new Error('L2 bootstrap overflow')
      this.pending.push(update)
      if (this.seeding) return false
      this.seeding = true
      return true
    }
    this.apply(update, now)
    return false
  }

  seed(snapshot: NormalizedDepth, now: number) {
    const seq = Number(snapshot.sequence)
    if (snapshot.instrumentId !== this.instrument.id || snapshot.venue !== 'BINANCE'
      || !Number.isSafeInteger(seq) || seq <= 0) throw new Error('Invalid Binance L2 seed')
    const pairs = (rows: NormalizedDepth['bids']): Level[] => rows.map(({ price, quantity }) => [price, quantity])
    if (!this.core.apply(true, pairs(snapshot.bids), pairs(snapshot.asks))) throw new Error('Invalid Binance seed levels')
    this.sequence = seq
    this.boundCoverage(this.core.read(this.limit))
    for (const update of this.pending) this.apply(update, now)
    this.pending = []
    this.pendingLevels = 0
  }

  // The Binance seed has finite depth. Beyond a truncated tail, a later
  // update at one price cannot certify that intervening levels are known.
  private boundCoverage({ bids, asks }: { bids: Level[]; asks: Level[] }) {
    this.bidFloor = Math.max(this.bidFloor, this.core.fullEdge('bids'))
    this.askCeiling = Math.min(this.askCeiling, this.core.fullEdge('asks') || Infinity)
    if ((this.bidFloor && (bids[this.limit - 1]?.[0] ?? 0) < this.bidFloor)
      || (Number.isFinite(this.askCeiling) && (asks[this.limit - 1]?.[0] ?? Infinity) > this.askCeiling)) {
      throw new Error('Binance L2 coverage exhausted')
    }
  }

  private apply(update: DepthUpdate, now: number) {
    const { venue } = this.instrument
    const { sequence, snapshot, time } = update
    const last = this.sequence
    let { bids, asks } = update
    if (!snapshot) {
      if (last === null) throw new Error('L2 delta before snapshot')
      switch (venue) {
        case 'BINANCE':
          if (sequence < last || (this.bridged && sequence === last)) return
          if (update.first! > sequence || (this.bridged ? update.previous !== last : update.first! > last)) {
            throw new Error('Binance depth sequence gap')
          }
          break
        case 'OKX':
          if (update.previous !== last) throw new Error('OKX depth sequence gap')
          if (sequence === last) {
            if (bids.length || asks.length) throw new Error('OKX conflicting sequence')
            return
          }
          // OKX can reset to a lower seqId during maintenance with a valid predecessor.
          break
        case 'BYBIT':
          if (sequence === last && update.cross === this.cross) return
          if (sequence !== last + 1 || update.cross! < this.cross) throw new Error('Bybit depth sequence gap')
          break
        case 'HYPERLIQUID': {
          if (!update.removals || time <= this.updatedAt) throw new Error('Hyperliquid L2 ordering error')
          const old = this.core.read(capacity.HYPERLIQUID)
          bids = withDeletes(old.bids, update.removals[0], bids)
          asks = withDeletes(old.asks, update.removals[1], asks)
          break
        }
      }
    }
    if (time < this.updatedAt) throw new Error('L2 clock regression')
    if (!this.core.apply(snapshot, bids, asks)) throw new Error('Invalid or crossed L2 book')
    this.sequence = sequence
    this.cross = update.cross ?? 0
    this.bridged = true
    this.updatedAt = time
    this.applied++
    // A venue clock may lead ours continuously. Never show a future revision
    // and never let it displace the latest revision already known locally.
    this.advance(now)
    if (snapshot) {
      if (time > now) this.publish(null, now)
      this.ahead = []
    }
    const revision = this.revision()
    if (time <= now) this.publish(revision, now)
    else {
      if (this.ahead.length >= MAX_PENDING) throw new Error('L2 clock buffer overflow')
      this.ahead.push(revision)
    }
  }

  advance(now: number) {
    while (this.ahead.length && this.ahead[0].knownAt <= now) {
      const next = this.ahead.shift()!
      this.publish(next, next.knownAt)
    }
    if (this.recording && now > this.expiresAt) this.publish(null, now)
  }

  depth(now: number, staleMs: number): NormalizedDepth | null {
    this.advance(now)
    const current = this.visible
    return current && current.knownAt <= now && now - current.knownAt <= staleMs ? current : null
  }

  private revision(): NormalizedDepth {
    const { id: instrumentId, venue, venueSymbol, quantityUnit } = this.instrument
    const { bids, asks } = this.core.read(this.limit)
    if (venue === 'BINANCE') this.boundCoverage({ bids, asks })
    const convert = ([price, quantity]: Level) => ({ price, quantity, quantityUnit })
    return { instrumentId, venue, venueSymbol, knownAt: this.updatedAt,
      sequence: venue === 'HYPERLIQUID' ? null : String(this.sequence), bids: bids.map(convert), asks: asks.map(convert) }
  }
}

// Dedicated depth connection. An invalid delta revokes this subscription
// group's books synchronously. The independent ticker socket stays up.
export class VenueDepthStream {
  private readonly books = new Map<string, InstrumentBook>()
  private socket: WebSocketLike | null = null
  private retry?: ReturnType<typeof setTimeout>
  private timer?: ReturnType<typeof setInterval>
  private stopped = true
  private startedAt = 0
  private lastPing = 0
  private failures = 0
  private attempt = 0
  private lastError: string | null = null
  private readonly staleMs: number
  private readonly config: Partial<ResilientStreamConfig>
  private readonly factory: WebSocketFactory
  private readonly protocol: VenueStreamProtocol
  private readonly adapter: Pick<VenueAdapter, 'venue' | 'getDepth'>
  private readonly now: () => number
  private readonly snapshotOnly: boolean

  constructor(options: {
    adapter: Pick<VenueAdapter, 'venue' | 'getDepth'>; protocol: VenueStreamProtocol; instruments: NormalizedInstrument[]
    factory: WebSocketFactory; now: () => number; limit: number; config: Partial<ResilientStreamConfig>
    staleMs: number; snapshotOnly: boolean; record?: DepthRecorder
  }) {
    this.adapter = options.adapter
    this.protocol = options.protocol
    this.factory = options.factory
    this.config = options.config
    this.now = options.now
    this.staleMs = options.staleMs
    this.snapshotOnly = options.snapshotOnly
    for (const instrument of options.instruments) this.books.set(instrument.venueSymbol, new InstrumentBook(instrument, options.limit, options.staleMs, options.record))
  }

  start() {
    if (!this.stopped) return
    this.stopped = false
    this.connect()
    this.timer = setInterval(() => this.tick(), 1000)
  }

  stop() {
    this.stopped = true
    clearInterval(this.timer)
    clearTimeout(this.retry)
    this.disconnect()
  }

  private disconnect() {
    const socket = this.socket
    this.socket = null
    for (const book of this.books.values()) book.reset(this.now())
    try { socket?.close(1000, 'reset') } catch { /* Detached socket */ }
  }

  private fail(reason: string) {
    if (this.stopped) return
    this.failures++
    this.lastError = reason
    this.disconnect()
    const delay = Math.min(this.config.reconnectMaxMs ?? 30_000, (this.config.reconnectBaseMs ?? 500) * 2 ** Math.min(this.attempt++, 10))
    this.retry = setTimeout(() => this.connect(), delay)
  }

  private tick() {
    if (!this.socket) return
    const now = this.now()
    for (const book of this.books.values()) book.advance(now)
    const timeout = Math.max(30_000, this.staleMs * 2)
    if ([...this.books.values()].some(book => now - (book.updatedAt || this.startedAt) > timeout)) {
      this.fail('L2 data timeout')
      return
    }
    const heartbeat = this.config.heartbeatMs ?? 15_000
    if (!heartbeat || now - this.lastPing < heartbeat || this.socket.readyState !== 1) return
    this.lastPing = now
    try {
      const ping = this.protocol.heartbeat()
      if (ping) this.socket.send(ping)
    } catch { this.fail('L2 heartbeat failed') }
  }

  private connect() {
    if (this.stopped) return
    this.startedAt = this.lastPing = this.now()
    let socket: WebSocketLike
    try { socket = this.socket = this.factory(this.protocol.url) }
    catch { this.fail('L2 connect failed'); return }
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return
      try {
        for (const frame of depthSubscriptions(this.adapter.venue, [...this.books.keys()], this.snapshotOnly)) socket.send(frame)
      } catch { this.fail('L2 subscribe failed') }
    })
    socket.addEventListener('message', ({ data }) => {
      if (this.socket !== socket) return
      try {
        for (const update of depthUpdates(this.adapter.venue, data, this.snapshotOnly)) {
          const book = this.books.get(update.symbol)
          if (!book || !update.time || update.time > this.now() + 5000) throw new Error('Invalid depth identity or time')
          if (book.push(update, this.now())) void this.bootstrap(socket, book)
        }
        this.ready()
      } catch (error) {
        this.fail(error instanceof SyntaxError ? 'Invalid L2 JSON' : error instanceof Error && error.constructor === Error ? error.message : 'L2 decode failed')
      }
    })
    for (const event of ['close', 'error'] as const) socket.addEventListener(event, () => {
      if (this.socket === socket) this.fail('L2 socket ' + event)
    })
  }

  private ready() {
    if ([...this.books.values()].every(book => book.updatedAt)) {
      this.attempt = 0
      this.lastError = null
    }
  }

  private async bootstrap(socket: WebSocketLike, book: InstrumentBook) {
    try {
      const response = await this.adapter.getDepth(book.instrument, capacity.BINANCE)
      if (this.socket !== socket) return
      if (response.status !== 'SUPPORTED') throw new Error('No depth snapshot')
      book.seed(response.data, this.now())
      this.ready()
    } catch {
      if (this.socket === socket) this.fail('Binance L2 bootstrap failed')
    }
  }

  get(symbol: string, now: number) {
    const book = this.books.get(symbol)
    if (!book) return
    const depth = book.depth(now, this.staleMs)
    const state = !this.socket ? 'DISCONNECTED' : depth ? 'LIVE' : book.updatedAt > now ? 'WAITING' : book.updatedAt ? 'STALE' : 'SYNCING'
    const source = this.adapter.venue === 'HYPERLIQUID' && this.snapshotOnly ? 'WS_SNAPSHOT' : 'WS_DELTA'
    return { depth, status: { instrumentId: book.instrument.id, venue: this.adapter.venue, symbol,
      source, state, engine: book.core.engine, sourceAt: book.updatedAt || null, updatedAt: depth?.knownAt ?? null, staleAfterMs: this.staleMs,
      applied: book.applied, resets: this.failures, error: this.lastError } }
  }
}
