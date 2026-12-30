import type { VenueStreamProtocol } from '../venues/streamTypes.ts'
import type { NormalizedInstrument, NormalizedTopOfBook } from '../venues/types.ts'
import { VenueCore, venueCodes, venueModule } from './venueCore.ts'

// Same bounds as feed.rs. A top-of-book frame is well under 2 KB.
export const MAX_QUEUED_FRAMES = 512
export const MAX_QUEUED_BYTES = 1 << 20
/** In UTF-16 units. As UTF-8, one frame of this length still fits an empty queue. */
export const MAX_FRAME_LENGTH = MAX_QUEUED_BYTES >> 2
const MAX_FUTURE_MS = 5_000

export interface FeedUpdate {
  /** Merged state of every quote that changed, one entry per instrument. */
  quotes: NormalizedTopOfBook[]
  lastSuccessfulAt: number | null
  /** A fresh two-sided quote arrived, so the connection is healthy again. */
  recovered: boolean
  /** Frames decoded by the TypeScript reference on behalf of Rust. */
  deferred: number
  /** The frame that broke the protocol. Later frames were not processed. */
  failure: { error: unknown } | null
}

/**
 * Bounded queue, decoder and per-side merge for one connection. `push` returns
 * false when the queue is full and the caller has to drain first. Frames are
 * never dropped, because deltas after a gap would describe the wrong book.
 */
export interface FeedProcessor {
  readonly engine: 'ts' | 'rust-wasm'
  push(data: unknown, receivedAt: number): boolean
  drain(): FeedUpdate
  /** Forget the queue and all quotes. Required after a failure or an exception. */
  reset(): void
}

export type FeedProcessorFactory = (
  protocol: VenueStreamProtocol, instruments: ReadonlyMap<string, NormalizedInstrument>, staleAfterMs: number,
) => FeedProcessor

/** TypeScript reference. Keep feed.rs in step with every rule here. */
export class ReferenceProcessor implements FeedProcessor {
  readonly engine = 'ts'
  private readonly protocol: VenueStreamProtocol
  private readonly instruments: ReadonlyMap<string, NormalizedInstrument>
  private readonly staleAfterMs: number
  private readonly quotes = new Map<string, NormalizedTopOfBook>()
  private readonly sideTimes = new Map<string, { bid: number; ask: number }>()
  private queue: { data: unknown; receivedAt: number }[] = []
  private queuedLength = 0
  private lastSuccessfulAt: number | null = null

  constructor(...[protocol, instruments, staleAfterMs]: Parameters<FeedProcessorFactory>) {
    this.protocol = protocol
    this.instruments = instruments
    this.staleAfterMs = staleAfterMs
  }

  push(data: unknown, receivedAt: number): boolean {
    const length = typeof data === 'string' ? data.length : 0
    if (this.queue.length >= MAX_QUEUED_FRAMES || this.queuedLength + length > MAX_QUEUED_BYTES) return false
    this.queue.push({ data, receivedAt })
    this.queuedLength += length
    return true
  }

  drain(): FeedUpdate {
    const frames = this.queue
    this.queue = []
    this.queuedLength = 0
    const changed = new Set<string>()
    let recovered = false, failure: FeedUpdate['failure'] = null
    for (const { data, receivedAt } of frames) {
      let updates: NormalizedTopOfBook[]
      try { updates = this.protocol.isHeartbeat(data) ? [] : this.protocol.parse(data, this.instruments, receivedAt) }
      catch (error) { failure = { error }; break }
      for (const update of updates) recovered = this.merge(update, receivedAt, changed) || recovered
    }
    return {
      quotes: [...changed].map(id => this.quotes.get(id)!), lastSuccessfulAt: this.lastSuccessfulAt,
      recovered, deferred: 0, failure,
    }
  }

  reset(): void {
    this.queue = []
    this.queuedLength = 0
    this.quotes.clear()
    this.sideTimes.clear()
    this.lastSuccessfulAt = null
  }

  private merge(update: NormalizedTopOfBook, receivedAt: number, changed: Set<string>): boolean {
    const { instrumentId, observedAt } = update
    if (!Number.isFinite(observedAt) || observedAt <= 0 || observedAt > receivedAt + MAX_FUTURE_MS) return false
    const previous = this.quotes.get(instrumentId)
    const times = this.sideTimes.get(instrumentId) ?? { bid: 0, ask: 0 }
    const bidUpdated = update.bid !== null && observedAt >= times.bid
    const askUpdated = update.ask !== null && observedAt >= times.ask
    if (!bidUpdated && !askUpdated) return false
    if (bidUpdated) times.bid = observedAt
    if (askUpdated) times.ask = observedAt
    this.sideTimes.set(instrumentId, times)
    // A delta must never refresh the untouched side or carry size to a new price.
    const quote = {
      ...update,
      bid: bidUpdated ? update.bid : previous?.bid ?? null,
      ask: askUpdated ? update.ask : previous?.ask ?? null,
      bidSize: bidUpdated ? update.bidSize : previous?.bidSize ?? null,
      askSize: askUpdated ? update.askSize : previous?.askSize ?? null,
      observedAt: Math.min(times.bid, times.ask),
    }
    this.quotes.set(instrumentId, quote)
    changed.add(instrumentId)
    if (!quote.bid || !quote.ask || quote.bid < 0 || quote.ask < quote.bid || !quote.observedAt) return false
    this.lastSuccessfulAt = Math.max(this.lastSuccessfulAt ?? 0, Math.min(receivedAt, quote.observedAt))
    return receivedAt - this.lastSuccessfulAt <= this.staleAfterMs
  }
}

const nullable = (value: number): number | null => Number.isNaN(value) ? null : value

/** Queue, decoding and merge state live in Rust. This class only moves data. */
export class WasmProcessor implements FeedProcessor {
  readonly engine = 'rust-wasm'
  private readonly core: VenueCore
  private readonly protocol: VenueStreamProtocol
  private readonly instruments: ReadonlyMap<string, NormalizedInstrument>
  private readonly rows: NormalizedInstrument[]
  private readonly staleAfterMs: number

  constructor(module: WebAssembly.Module, ...[protocol, instruments, staleAfterMs]: Parameters<FeedProcessorFactory>) {
    this.core = new VenueCore(module)
    this.protocol = protocol
    this.instruments = instruments
    this.rows = [...instruments.values()]
    this.staleAfterMs = staleAfterMs
    this.open()
  }

  private open(): void {
    let ok = this.core.call('venue_feed_open', venueCodes[this.protocol.venue], this.staleAfterMs)
    for (const symbol of this.instruments.keys()) ok &&= this.core.call('venue_feed_add', this.core.writeText(symbol))
    if (!ok) throw new Error(`Cannot open ${this.protocol.venue} feed`)
  }

  push(data: unknown, receivedAt: number): boolean {
    // Sockets deliver text. Decoded objects only come from tests and replays.
    const text = typeof data === 'string' ? data : JSON.stringify(data) ?? ''
    const status = this.core.call('venue_feed_push', this.core.writeText(text), receivedAt)
    if (!status) throw new Error(`${this.protocol.venue} feed rejected a frame`)
    return status === 1
  }

  drain(): FeedUpdate {
    let deferred = 0, failure: FeedUpdate['failure'] = null
    for (let status = this.core.call('venue_feed_drain'); status !== 0; status = this.core.call('venue_feed_drain')) {
      deferred += 1
      const receivedAt = this.core.numbers(1)[0]
      const text = this.core.text(8, status - 1)
      let updates: NormalizedTopOfBook[]
      try { updates = this.protocol.isHeartbeat(text) ? [] : this.protocol.parse(text, this.instruments, receivedAt) }
      catch (error) { failure = { error }; break }
      for (const { instrumentId, bid, ask, bidSize, askSize, observedAt } of updates) {
        this.core.writeNumbers([bid, ask, bidSize, askSize].map(value => value ?? NaN))
        this.core.call('venue_feed_apply', this.rows.findIndex(row => row.id === instrumentId), observedAt, receivedAt)
      }
    }
    const count = this.core.call('venue_feed_take')
    const [recovered, lastSuccessfulAt, ...values] = this.core.numbers(2 + count * 6)
    const quotes: NormalizedTopOfBook[] = []
    for (let i = 0; i < values.length; i += 6) {
      const { id, venue, venueSymbol } = this.rows[values[i]]
      quotes.push({
        instrumentId: id, venue, venueSymbol,
        bid: nullable(values[i + 1]), ask: nullable(values[i + 2]),
        bidSize: nullable(values[i + 3]), askSize: nullable(values[i + 4]), observedAt: values[i + 5],
      })
    }
    return { quotes, lastSuccessfulAt: nullable(lastSuccessfulAt), recovered: recovered === 1, deferred, failure }
  }

  reset(): void {
    // Reopening also covers an instance that was replaced after a trap.
    this.open()
  }
}

/** Rust decodes the four built-in wire formats. Other protocols stay in TypeScript. */
export const createFeedProcessor: FeedProcessorFactory = (protocol, instruments, staleAfterMs) => {
  const module = protocol.nativeDecoder ? venueModule() : undefined
  return module
    ? new WasmProcessor(module, protocol, instruments, staleAfterMs)
    : new ReferenceProcessor(protocol, instruments, staleAfterMs)
}
