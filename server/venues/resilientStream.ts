import type { NormalizedInstrument, NormalizedTopOfBook, VenueHealth } from './types.ts'
import type {
  VenueIngestionStats, VenueStreamProtocol, VenueStreamSnapshot, WebSocketEventLike, WebSocketFactory, WebSocketLike,
} from './streamTypes.ts'
import { createFeedProcessor, MAX_FRAME_LENGTH, type FeedProcessor, type FeedProcessorFactory } from '../compute/venueFeed.ts'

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

/**
 * Owns the socket, timers and health of one venue. Frames wait in the bounded
 * queue of a FeedProcessor and are handled together once per event-loop turn.
 * Everything that reads or changes the connection state flushes first, so the
 * outcome is the same as handling each frame when it arrived.
 */
export class ResilientVenueStream {
  private socket: WebSocketLike | null = null
  private stopped = true
  private connectedAt = 0
  private lastMessageAt: number | null = null
  private lastSuccessfulAt: number | null = null
  private failureCount = 0
  private reconnectAttempt = 0
  private error: string | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private staleTimer: ReturnType<typeof setInterval> | null = null
  private readonly quotes = new Map<string, NormalizedTopOfBook>()
  private readonly processor: FeedProcessor
  private readonly config: ResilientStreamConfig
  private flushHandle: ReturnType<typeof setImmediate> | null = null
  private queuedFrames = 0
  private readonly stats = { maxQueuedFrames: 0, receivedFrames: 0, batches: 0, backpressureDrains: 0, deferredFrames: 0 }

  constructor(
    private readonly protocol: VenueStreamProtocol,
    private readonly instruments: NormalizedInstrument[],
    private readonly factory: WebSocketFactory,
    config: Partial<ResilientStreamConfig> = {},
    private readonly now: () => number = Date.now,
    private readonly onChange: (snapshot: VenueStreamSnapshot) => void = () => undefined,
    createProcessor: FeedProcessorFactory = createFeedProcessor,
  ) {
    this.config = { ...DEFAULT_CONFIG, ...config }
    this.processor = createProcessor(protocol,
      new Map(instruments.map((instrument) => [instrument.venueSymbol, instrument])), this.config.staleAfterMs)
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.connect()
    this.staleTimer = setInterval(() => {
      this.flush()
      if (this.socket && this.now() - (this.lastSuccessfulAt ?? this.connectedAt) >= 2 * this.config.staleAfterMs) {
        this.fail(new Error('websocket quote timeout'))
      } else this.emit()
    }, Math.max(10, Math.min(this.config.staleAfterMs, 1_000)))
  }

  stop(): void {
    if (this.stopped) return
    this.flush()
    this.stopped = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    if (this.staleTimer) clearInterval(this.staleTimer)
    this.reconnectTimer = this.heartbeatTimer = this.staleTimer = null
    this.disconnect()
    this.emit()
  }

  snapshot(): VenueStreamSnapshot {
    this.flush()
    return this.currentSnapshot()
  }

  ingestion(): VenueIngestionStats {
    return { engine: this.processor.engine, queuedFrames: this.queuedFrames, ...this.stats }
  }

  /** Handle queued frames now. */
  flush(): void {
    if (this.flushHandle) clearImmediate(this.flushHandle)
    this.flushHandle = null
    if (!this.drain()) return
    this.emit()
  }

  private currentSnapshot(): VenueStreamSnapshot {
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
    this.connectedAt = this.now()
    socket.addEventListener('open', () => this.open(socket))
    socket.addEventListener('message', (event) => this.message(socket, messageData(event)))
    socket.addEventListener('error', () => {
      this.flush()
      if (socket !== this.socket || this.stopped) return
      this.fail(new Error('websocket error'))
    })
    socket.addEventListener('close', () => {
      this.flush()
      if (socket !== this.socket) return
      if (!this.stopped) this.fail(new Error('websocket closed'))
    })
    this.emit()
  }

  private open(socket: WebSocketLike): void {
    if (socket !== this.socket || this.stopped) return
    this.error = null
    try {
      for (const message of this.protocol.subscribe(this.instruments)) socket.send(message)
    } catch (error) { this.fail(error); return }
    if (this.config.heartbeatMs > 0 && this.protocol.heartbeat() !== null) {
      this.heartbeatTimer = setInterval(() => {
        if (socket !== this.socket || this.stopped || socket.readyState !== 1) return
        const heartbeat = this.protocol.heartbeat()
        try { if (heartbeat !== null) socket.send(heartbeat) } catch (error) { this.fail(error) }
      }, this.config.heartbeatMs)
    }
    this.emit()
  }

  private message(socket: WebSocketLike, data: unknown): void {
    if (socket !== this.socket || this.stopped) return
    const receivedAt = this.now()
    if (typeof data === 'string' && data.length > MAX_FRAME_LENGTH) {
      this.flush()
      this.fail(new RangeError(`venue frame exceeds ${MAX_FRAME_LENGTH} characters`))
      return
    }
    try {
      while (!this.processor.push(data, receivedAt)) {
        // Working here keeps the socket from being read, which is the only way
        // to slow a WebSocket down. Memory stays bounded and no frame is lost.
        this.stats.backpressureDrains += 1
        if (!this.drain()) throw new Error('venue frame does not fit the queue')
        if (socket !== this.socket) return
      }
    } catch (error) { this.fail(error); return }
    this.lastMessageAt = receivedAt
    this.queuedFrames += 1
    this.stats.receivedFrames += 1
    this.stats.maxQueuedFrames = Math.max(this.stats.maxQueuedFrames, this.queuedFrames)
    this.flushHandle ??= setImmediate(() => this.flush())
  }

  /** Returns whether there were frames to handle. */
  private drain(): boolean {
    if (this.queuedFrames === 0) return false
    this.queuedFrames = 0
    this.stats.batches += 1
    try {
      const update = this.processor.drain()
      this.stats.deferredFrames += update.deferred
      for (const quote of update.quotes) this.quotes.set(quote.instrumentId, quote)
      this.lastSuccessfulAt = update.lastSuccessfulAt
      if (update.recovered) {
        this.reconnectAttempt = 0
        this.error = null
      }
      if (update.failure) this.fail(update.failure.error)
    } catch (error) { this.fail(error) }
    return true
  }

  private disconnect(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = null
    const socket = this.socket
    this.socket = null
    if (this.flushHandle) clearImmediate(this.flushHandle)
    this.flushHandle = null
    this.queuedFrames = 0
    this.processor.reset()
    this.quotes.clear()
    this.lastSuccessfulAt = this.lastMessageAt = null
    try { if (socket && socket.readyState < 2) socket.close(1000, 'shutdown') }
    catch { /* The old socket has already been detached. */ }
  }

  private fail(error: unknown): void {
    if (this.stopped || this.reconnectTimer) return
    this.disconnect()
    this.failureCount += 1
    this.error = error instanceof Error ? error.message : String(error)
    const delay = Math.min(this.config.reconnectMaxMs, this.config.reconnectBaseMs * 2 ** this.reconnectAttempt)
    this.reconnectAttempt += 1
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect() }, delay)
    this.emit()
  }

  private emit(): void { this.onChange(this.currentSnapshot()) }
}
