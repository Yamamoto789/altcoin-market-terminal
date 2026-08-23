import type { NormalizedInstrument, NormalizedTopOfBook, VenueHealth } from './types.ts'
import type { VenueStreamProtocol, VenueStreamSnapshot, WebSocketEventLike, WebSocketFactory, WebSocketLike } from './streamTypes.ts'

export interface ResilientStreamConfig {
  staleAfterMs: number
  heartbeatMs: number
  reconnectBaseMs: number
  reconnectMaxMs: number
}

const DEFAULT_CONFIG: ResilientStreamConfig = {
  staleAfterMs: 30_000, heartbeatMs: 20_000, reconnectBaseMs: 500, reconnectMaxMs: 30_000,
}

const messageData = (event: WebSocketEventLike): unknown => {
  const data = event.data
  if (typeof data === 'string') return data
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data)
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data)
  return data
}

export class ResilientVenueStream {
  private socket: WebSocketLike | null = null
  private stopped = true
  private lastMessageAt: number | null = null
  private lastSuccessfulAt: number | null = null
  private failureCount = 0
  private reconnectAttempt = 0
  private error: string | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private staleTimer: ReturnType<typeof setInterval> | null = null
  private readonly quotes = new Map<string, NormalizedTopOfBook>()
  private readonly instrumentMap: ReadonlyMap<string, NormalizedInstrument>
  private readonly config: ResilientStreamConfig

  constructor(
    private readonly protocol: VenueStreamProtocol,
    private readonly instruments: NormalizedInstrument[],
    private readonly factory: WebSocketFactory,
    config: Partial<ResilientStreamConfig> = {},
    private readonly now: () => number = Date.now,
    private readonly onChange: (snapshot: VenueStreamSnapshot) => void = () => undefined,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config }
    this.instrumentMap = new Map(instruments.map((instrument) => [instrument.venueSymbol, instrument]))
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.connect()
    this.staleTimer = setInterval(() => this.emit(), Math.max(10, Math.min(this.config.staleAfterMs, 1_000)))
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    if (this.staleTimer) clearInterval(this.staleTimer)
    this.reconnectTimer = this.heartbeatTimer = this.staleTimer = null
    const socket = this.socket
    this.socket = null
    socket?.close(1000, 'shutdown')
    this.emit()
  }

  snapshot(): VenueStreamSnapshot {
    const observedAt = this.now()
    let state: VenueHealth['state']
    if (this.stopped || !this.socket) state = 'DISCONNECTED'
    else if (this.lastSuccessfulAt === null) state = 'DEGRADED'
    else if (observedAt - this.lastSuccessfulAt > this.config.staleAfterMs) state = 'STALE'
    else state = 'CONNECTED'
    return {
      venue: this.protocol.venue,
      health: {
        venue: this.protocol.venue, state, observedAt, lastSuccessfulAt: this.lastSuccessfulAt,
        latencyMs: null, error: this.error,
      },
      failureCount: this.failureCount, reconnectAttempt: this.reconnectAttempt,
      lastMessageAt: this.lastMessageAt, quotes: [...this.quotes.values()].sort((a, b) => a.instrumentId.localeCompare(b.instrumentId)),
    }
  }

  private connect(): void {
    if (this.stopped) return
    let socket: WebSocketLike
    try { socket = this.factory(this.protocol.url) } catch (error) { this.fail(error); return }
    this.socket = socket
    socket.addEventListener('open', () => this.open(socket))
    socket.addEventListener('message', (event) => this.message(socket, messageData(event)))
    socket.addEventListener('error', () => {
      if (socket !== this.socket || this.stopped) return
      this.error = 'websocket error'
      this.emit()
    })
    socket.addEventListener('close', () => {
      if (socket !== this.socket) return
      this.socket = null
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
      if (!this.stopped) this.fail(new Error('websocket closed'))
    })
    this.emit()
  }

  private open(socket: WebSocketLike): void {
    if (socket !== this.socket || this.stopped) return
    this.error = null
    for (const message of this.protocol.subscribe(this.instruments)) socket.send(message)
    if (this.config.heartbeatMs > 0 && this.protocol.heartbeat() !== null) {
      this.heartbeatTimer = setInterval(() => {
        if (socket !== this.socket || this.stopped || socket.readyState !== 1) return
        const heartbeat = this.protocol.heartbeat()
        if (heartbeat !== null) socket.send(heartbeat)
      }, this.config.heartbeatMs)
    }
    this.emit()
  }

  private message(socket: WebSocketLike, data: unknown): void {
    if (socket !== this.socket || this.stopped) return
    const receivedAt = this.now()
    this.lastMessageAt = receivedAt
    if (this.protocol.isHeartbeat(data)) { this.emit(); return }
    const updates = this.protocol.parse(data, this.instrumentMap, receivedAt)
    if (updates.length > 0) {
      for (const update of updates) {
        const previous = this.quotes.get(update.instrumentId)
        this.quotes.set(update.instrumentId, previous ? {
          ...update,
          bid: update.bid ?? previous.bid,
          ask: update.ask ?? previous.ask,
          bidSize: update.bidSize ?? previous.bidSize,
          askSize: update.askSize ?? previous.askSize,
        } : update)
      }
      this.lastSuccessfulAt = receivedAt
      this.reconnectAttempt = 0
      this.error = null
    }
    this.emit()
  }

  private fail(error: unknown): void {
    if (this.stopped) return
    this.failureCount += 1
    this.error = error instanceof Error ? error.message : String(error)
    this.socket = null
    const delay = Math.min(this.config.reconnectMaxMs, this.config.reconnectBaseMs * 2 ** this.reconnectAttempt)
    this.reconnectAttempt += 1
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect() }, delay)
    this.emit()
  }

  private emit(): void { this.onChange(this.snapshot()) }
}
