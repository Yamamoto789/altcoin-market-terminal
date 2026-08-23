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
  subscribe(instruments: NormalizedInstrument[]): string[]
  heartbeat(): string | null
  isHeartbeat(message: unknown): boolean
  parse(message: unknown, instruments: ReadonlyMap<string, NormalizedInstrument>, receivedAt: number): NormalizedTopOfBook[]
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
