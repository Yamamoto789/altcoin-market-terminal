import type { VenueId } from '../storage/types.ts'
import type { NormalizedDepthLevel, QuantityUnit } from '../venues/types.ts'
import { venueCodes, venueCore } from './venueCore.ts'

/** Price and quantity pairs that Rust validated. They replace the raw level arrays in a response. */
export class DecodedLevels {
  readonly pairs: Float64Array
  constructor(pairs: Float64Array) { this.pairs = pairs }

  toLevels(quantityUnit: QuantityUnit): NormalizedDepthLevel[] {
    return Array.from({ length: this.pairs.length / 2 }, (_, i) =>
      ({ price: this.pairs[2 * i], quantity: this.pairs[2 * i + 1], quantityUnit }))
  }
}

/** Larger bodies are not depth snapshots. Leave them to JSON.parse. */
const MAX_BODY_LENGTH = 1 << 21

/**
 * Decodes a depth response into the shape that the venue sent, with levels
 * already converted. The adapters read both shapes. Rust declines error
 * envelopes and unusual types, so adapters report those as before.
 */
function decodeBook(venue: VenueId, body: string, limit: number): unknown {
  const core = venueCore()
  const length = core && body.length <= MAX_BODY_LENGTH
    ? core.call('venue_book_decode', venueCodes[venue], core.writeText(body), limit) : 0
  if (!core || length === 0) return JSON.parse(body)
  const [sequenceValue, timeValue, bidCount, askCount] = core.numbers(length)
  const levels = core.numbers(length).slice(4)
  const bids = new DecodedLevels(levels.subarray(0, 2 * bidCount))
  const asks = new DecodedLevels(levels.subarray(2 * bidCount, 2 * (bidCount + askCount)))
  const sequence = Number.isNaN(sequenceValue) ? undefined : sequenceValue
  const time = Number.isNaN(timeValue) ? null : timeValue
  switch (venue) {
    case 'BINANCE': return { bids, asks, lastUpdateId: sequence, E: time }
    case 'OKX': return { code: '0', data: [{ bids, asks, seqId: sequence, ts: time }] }
    case 'BYBIT': return { retCode: 0, result: { b: bids, a: asks, u: sequence, ts: time } }
    case 'HYPERLIQUID': return { levels: [bids, asks], time }
  }
}

/** `limit` applies to venues without a limit parameter. It counts levels as sent. */
export const bookDecoder = (venue: VenueId, limit = 0x7fff_ffff) => (body: string): unknown => decodeBook(venue, body, limit)
