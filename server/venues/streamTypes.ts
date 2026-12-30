import type { VenueId } from '../storage/types.ts'
import type { NormalizedInstrument, NormalizedTopOfBook, VenueHealth } from './types.ts'

export interface WebSocketEventLike {
  data?: unknown
}

export interface WebSocketLike {
  readonly readyState: number
  addEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: WebSocketEventLike) => void): void
  send(data: string): void
  close(code?: number, reason?: string): void
}

export type WebSocketFactory = (url: string) => WebSocketLike

export interface VenueStreamProtocol {
  readonly venue: VenueId
  readonly url: string
  /** The wire format has a Rust decoder that matches `isHeartbeat` and `parse`. */
  readonly nativeDecoder?: boolean
  subscribe(instruments: NormalizedInstrument[]): string[]
  heartbeat(): string | null
  isHeartbeat(message: unknown): boolean
  parse(message: unknown, instruments: ReadonlyMap<string, NormalizedInstrument>, receivedAt: number): NormalizedTopOfBook[]
}

export interface VenueIngestionStats {
  engine: 'ts' | 'rust-wasm'
  queuedFrames: number
  maxQueuedFrames: number
  receivedFrames: number
  /** Queue drains. Several frames share one drain when they arrive in a burst. */
  batches: number
  /** Drains forced by a full queue. The socket handler does the work before it accepts more. */
  backpressureDrains: number
  /** Unusual frames that Rust handed to the TypeScript decoder. */
  deferredFrames: number
}

export interface VenueStreamSnapshot {
  venue: VenueId
  health: VenueHealth
  failureCount: number
  reconnectAttempt: number
  lastMessageAt: number | null
  quotes: NormalizedTopOfBook[]
}

export const browserWebSocketFactory: WebSocketFactory = (url) => new WebSocket(url) as WebSocketLike
