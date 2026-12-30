import { inflateRawSync } from 'node:zlib'
import type { Level } from '../compute/l2Book.ts'
import type { VenueId } from '../storage/types.ts'
import type { NormalizedInstrument } from './types.ts'

export interface DepthUpdate {
  symbol: string
  snapshot: boolean
  time: number
  sequence: number
  first?: number
  previous?: number
  cross?: number
  bids: Level[]
  asks: Level[]
  removals?: [number[], number[]]
}

export function supportsL2(instrument: NormalizedInstrument) {
  if (instrument.venue === 'BINANCE' || instrument.venue === 'BYBIT') {
    return instrument.contractType === 'LINEAR' && instrument.marketType !== 'SPOT'
  }
  return true
}

export function depthSubscriptions(venue: VenueId, symbols: string[], snapshotOnly: boolean): string[] {
  switch (venue) {
    case 'BINANCE': return [JSON.stringify({ method: 'SUBSCRIBE', params: symbols.map(s => s.toLowerCase() + '@depth'), id: 2 })]
    case 'OKX': return [JSON.stringify({ op: 'subscribe', args: symbols.map(instId => ({ channel: 'books', instId })) })]
    case 'BYBIT': return [JSON.stringify({ op: 'subscribe', args: symbols.map(s => 'orderbook.50.' + s) })]
    case 'HYPERLIQUID': return symbols.map(coin => JSON.stringify({
      method: 'subscribe', subscription: snapshotOnly ? { type: 'l2Book', coin } : { type: 'l2', c: coin },
    }))
  }
}

type Row = Record<string, unknown>
function row(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid L2 object')
  return value as Row
}
function symbol(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new Error('Missing L2 symbol')
  return value
}
function number(value: unknown): number {
  const n = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new Error('Invalid L2 number')
  return n
}
function id(value: unknown) {
  const n = number(value)
  if (!Number.isSafeInteger(n)) throw new Error('Invalid L2 sequence')
  return n
}
function pair(value: unknown) {
  if (!Array.isArray(value) || value.length !== 2) throw new Error('Expected both L2 sides')
  return value
}
function levels(value: unknown, format: 'array' | 'full' | 'diff' = 'array'): Level[] {
  if (!Array.isArray(value) || value.length > 8192) throw new Error('Invalid L2 levels')
  return value.map(item => {
    if (format === 'array') {
      if (!Array.isArray(item)) throw new Error('Invalid price level')
      return [number(item[0]), number(item[1])]
    }
    const level = row(item)
    return format === 'full' ? [number(level.px), number(level.sz)] : [number(level.p), number(level.s)]
  })
}

function hyperliquid(value: Row): DepthUpdate {
  if (value.channel === 'l2Book' || row(value.data).s) {
    const data = row(value.channel === 'l2Book' ? value.data : row(value.data).s)
    const [bids, asks] = pair(data.levels)
    return { symbol: symbol(data.coin), snapshot: true, time: id(data.time), sequence: id(data.time),
      bids: levels(bids, 'full'), asks: levels(asks, 'full') }
  }
  const envelope = row(value.data)
  const diff = typeof envelope.c === 'string'
    ? row(JSON.parse(inflateRawSync(Buffer.from(envelope.c, 'base64'), { maxOutputLength: 128 * 1024 }).toString('utf8')))
    : row(envelope.u)
  const [bids, asks] = pair(diff.l)
  const [rb, ra] = pair(diff.r)
  if (!Array.isArray(rb) || !Array.isArray(ra)) throw new Error('Invalid L2 removals')
  return { symbol: symbol(diff.c), snapshot: false, time: id(diff.t), sequence: id(diff.t),
    bids: levels(bids, 'diff'), asks: levels(asks, 'diff'), removals: [rb.map(id), ra.map(id)] }
}

// Malformed depth messages invalidate the book. Never skip a bad level in a delta.
export function depthUpdates(venue: VenueId, raw: unknown, snapshotOnly = false): DepthUpdate[] {
  if (raw === 'pong') return []
  if (typeof raw !== 'string' || raw.length > 1_048_576) throw new Error('Invalid L2 frame')
  const msg = row(JSON.parse(raw))
  if (msg.event === 'error' || msg.channel === 'error' || msg.success === false || msg.error
    || (venue === 'BINANCE' && msg.code !== undefined)) throw new Error('L2 subscription rejected')
  switch (venue) {
    case 'BINANCE': {
      if (msg.result === null && msg.id === 2) return []
      const data = msg.data === undefined ? msg : row(msg.data)
      if (data.e !== 'depthUpdate') throw new Error('Unexpected Binance L2 event')
      return [{ symbol: symbol(data.s), snapshot: false, time: id(data.E), sequence: id(data.u),
        first: id(data.U), previous: id(data.pu), bids: levels(data.b), asks: levels(data.a) }]
    }
    case 'OKX': {
      if (msg.event === 'subscribe' || msg.event === 'notice') return []
      const arg = row(msg.arg)
      if (arg.channel !== 'books' || !Array.isArray(msg.data) || !msg.data.length
        || !['snapshot', 'update'].includes(String(msg.action))) throw new Error('Invalid OKX depth frame')
      return msg.data.map(item => {
        const data = row(item)
        const snapshot = msg.action === 'snapshot'
        if (snapshot && data.prevSeqId !== -1) throw new Error('Invalid OKX snapshot')
        return { symbol: symbol(arg.instId), snapshot, time: id(data.ts), sequence: id(data.seqId),
          previous: snapshot ? undefined : id(data.prevSeqId), bids: levels(data.bids), asks: levels(data.asks) }
      })
    }
    case 'BYBIT': {
      if (msg.op === 'subscribe' || msg.op === 'pong' || msg.op === 'ping') return []
      const data = row(msg.data)
      if (msg.topic !== 'orderbook.50.' + symbol(data.s) || (msg.type !== 'snapshot' && msg.type !== 'delta')) {
        throw new Error('Invalid Bybit depth frame')
      }
      return [{ symbol: symbol(data.s), snapshot: msg.type === 'snapshot' || id(data.u) === 1,
        time: id(msg.ts), sequence: id(data.u), cross: id(data.seq), bids: levels(data.b), asks: levels(data.a) }]
    }
    case 'HYPERLIQUID':
      if (msg.channel === 'subscriptionResponse' || msg.channel === 'pong') return []
      if (msg.channel !== (snapshotOnly ? 'l2Book' : 'l2')) throw new Error('Unexpected Hyperliquid L2 channel')
      return [hyperliquid(msg)]
  }
}
