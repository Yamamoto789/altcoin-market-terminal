import type { VenueId } from '../storage/types.ts'
import type { NormalizedInstrument, NormalizedTopOfBook } from './types.ts'
import type { VenueStreamProtocol } from './streamTypes.ts'

const numberOrNull = (value: unknown): number | null => {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value !== '' ? Number(value) : Number.NaN
  return Number.isFinite(parsed) ? parsed : null
}

function decoded(message: unknown): unknown {
  if (typeof message !== 'string') return message
  try { return JSON.parse(message) as unknown } catch { return message }
}

function quote(
  instrument: NormalizedInstrument | undefined, bid: unknown, ask: unknown, bidSize: unknown, askSize: unknown, observedAt: number,
): NormalizedTopOfBook[] {
  if (!instrument) return []
  const normalized = { bid: numberOrNull(bid), ask: numberOrNull(ask), bidSize: numberOrNull(bidSize), askSize: numberOrNull(askSize) }
  if (normalized.bid === null && normalized.ask === null) return []
  return [{
    instrumentId: instrument.id, venue: instrument.venue, venueSymbol: instrument.venueSymbol,
    ...normalized, observedAt,
  }]
}

// These parsers are the reference for rust/market-core/src/venues/feed.rs.
abstract class BaseProtocol implements VenueStreamProtocol {
  readonly nativeDecoder = true
  abstract readonly venue: VenueId
  abstract readonly url: string
  abstract subscribe(instruments: NormalizedInstrument[]): string[]
  abstract heartbeat(): string | null
  abstract isHeartbeat(message: unknown): boolean
  abstract parse(message: unknown, instruments: ReadonlyMap<string, NormalizedInstrument>, receivedAt: number): NormalizedTopOfBook[]
}

export class BinanceStreamProtocol extends BaseProtocol {
  readonly venue = 'BINANCE' as const
  readonly url = 'wss://fstream.binance.com/public/stream'

  subscribe(instruments: NormalizedInstrument[]): string[] {
    return instruments.length === 0 ? [] : [JSON.stringify({
      method: 'SUBSCRIBE', params: instruments.map((instrument) => `${instrument.venueSymbol.toLowerCase()}@bookTicker`), id: 1,
    })]
  }

  heartbeat(): null { return null }
  isHeartbeat(): boolean { return false }

  parse(message: unknown, instruments: ReadonlyMap<string, NormalizedInstrument>, receivedAt: number): NormalizedTopOfBook[] {
    const value = decoded(message) as { data?: unknown; s?: unknown; b?: unknown; a?: unknown; B?: unknown; A?: unknown; E?: unknown }
    const payload = (value && typeof value === 'object' && value.data && typeof value.data === 'object' ? value.data : value) as typeof value
    const symbol = typeof payload?.s === 'string' ? payload.s : ''
    return quote(instruments.get(symbol), payload?.b, payload?.a, payload?.B, payload?.A, numberOrNull(payload?.E) ?? receivedAt)
  }
}

export class OkxStreamProtocol extends BaseProtocol {
  readonly venue = 'OKX' as const
  readonly url = 'wss://ws.okx.com:8443/ws/v5/public'

  subscribe(instruments: NormalizedInstrument[]): string[] {
    return instruments.length === 0 ? [] : [JSON.stringify({
      id: 'topbook', op: 'subscribe', args: instruments.map((instrument) => ({ channel: 'tickers', instId: instrument.venueSymbol })),
    })]
  }

  heartbeat(): string { return 'ping' }
  isHeartbeat(message: unknown): boolean { return message === 'pong' }

  parse(message: unknown, instruments: ReadonlyMap<string, NormalizedInstrument>, receivedAt: number): NormalizedTopOfBook[] {
    const value = decoded(message) as { arg?: { channel?: unknown; instId?: unknown }; data?: unknown[] }
    if (value?.arg?.channel !== 'tickers' || typeof value.arg.instId !== 'string' || !Array.isArray(value.data)) return []
    const instrument = instruments.get(value.arg.instId)
    return value.data.flatMap((item) => {
      const row = item as { bidPx?: unknown; askPx?: unknown; bidSz?: unknown; askSz?: unknown; ts?: unknown }
      return quote(instrument, row.bidPx, row.askPx, row.bidSz, row.askSz, numberOrNull(row.ts) ?? receivedAt)
    })
  }
}

export class BybitStreamProtocol extends BaseProtocol {
  readonly venue = 'BYBIT' as const
  readonly url = 'wss://stream.bybit.com/v5/public/linear'

  subscribe(instruments: NormalizedInstrument[]): string[] {
    return instruments.length === 0 ? [] : [JSON.stringify({
      req_id: 'top-book', op: 'subscribe', args: instruments.map((instrument) => `tickers.${instrument.venueSymbol}`),
    })]
  }

  heartbeat(): string { return JSON.stringify({ op: 'ping' }) }
  isHeartbeat(message: unknown): boolean {
    const value = decoded(message) as { op?: unknown; ret_msg?: unknown }
    return value?.op === 'pong' || value?.ret_msg === 'pong'
  }

  parse(message: unknown, instruments: ReadonlyMap<string, NormalizedInstrument>, receivedAt: number): NormalizedTopOfBook[] {
    const value = decoded(message) as { topic?: unknown; ts?: unknown; data?: unknown }
    if (typeof value?.topic !== 'string' || !value.topic.startsWith('tickers.') || !value.data || typeof value.data !== 'object') return []
    const symbol = value.topic.slice('tickers.'.length)
    const row = value.data as { bid1Price?: unknown; ask1Price?: unknown; bid1Size?: unknown; ask1Size?: unknown }
    return quote(instruments.get(symbol), row.bid1Price, row.ask1Price, row.bid1Size, row.ask1Size, numberOrNull(value.ts) ?? receivedAt)
  }
}

export class HyperliquidStreamProtocol extends BaseProtocol {
  readonly venue = 'HYPERLIQUID' as const
  readonly url = 'wss://api.hyperliquid.xyz/ws'

  subscribe(instruments: NormalizedInstrument[]): string[] {
    return instruments.map((instrument) => JSON.stringify({
      method: 'subscribe', subscription: { type: 'bbo', coin: instrument.venueSymbol },
    }))
  }

  heartbeat(): string { return JSON.stringify({ method: 'ping' }) }
  isHeartbeat(message: unknown): boolean {
    const value = decoded(message) as { channel?: unknown }
    return value?.channel === 'pong'
  }

  parse(message: unknown, instruments: ReadonlyMap<string, NormalizedInstrument>, receivedAt: number): NormalizedTopOfBook[] {
    const value = decoded(message) as { channel?: unknown; data?: { coin?: unknown; time?: unknown; bbo?: unknown[] } }
    if (value?.channel !== 'bbo' || typeof value.data?.coin !== 'string' || !Array.isArray(value.data.bbo)) return []
    const [bid, ask] = value.data.bbo as ({ px?: unknown; sz?: unknown } | null)[]
    return quote(instruments.get(value.data.coin), bid?.px, ask?.px, bid?.sz, ask?.sz, numberOrNull(value.data.time) ?? receivedAt)
  }
}

export const venueStreamProtocols = (): VenueStreamProtocol[] => [
  new BinanceStreamProtocol(), new OkxStreamProtocol(), new BybitStreamProtocol(), new HyperliquidStreamProtocol(),
]
