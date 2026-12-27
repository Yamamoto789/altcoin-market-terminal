import assert from 'node:assert/strict'
import { buildRelativeValueSnapshot } from '../server/domain/relativeValue.ts'
import type { MultiVenueFeedSnapshot, VenueInstrumentFeed, VenueFeedStatus } from '../server/venues/feedManager.ts'
import type { VenueId } from '../server/storage/types.ts'
import Fastify from 'fastify'
import { registerRoutes } from '../server/api/routes.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'
import type { MultiVenueFeedManager } from '../server/venues/feedManager.ts'

const now = 1_700_000_010_000

const status = (venue: VenueId, state: VenueFeedStatus['health']['state'] = 'CONNECTED'): VenueFeedStatus => ({
  venue,
  health: { venue, state, observedAt: now, lastSuccessfulAt: now, latencyMs: 1, error: null },
  failureCount: 0, instrumentsDiscovered: 1, instrumentsTracked: 1,
  restLastSuccessfulAt: now, streamLastMessageAt: now, reconnectAttempt: 0,
})

const feed = (input: {
  venue: VenueId
  bid: number | null
  ask: number | null
  observedAt?: number
  quote?: string
  settle?: string
  fundingRate?: number | null
  fundingInterval?: number | null
  nextFundingAt?: number | null
}): VenueInstrumentFeed => {
  const quote = input.quote ?? 'USDT', settle = input.settle ?? 'USDT', symbol = `${input.venue}-BTC-PERP`
  return {
    instrument: {
      id: `${input.venue}:PERPETUAL:${symbol}`, canonicalId: `BTC:${quote}:${settle}:PERPETUAL:NONE`,
      venue: input.venue, venueSymbol: symbol, base: 'BTC', quote, settle, marketType: 'PERPETUAL', contractType: 'LINEAR',
      contractMultiplier: 1, contractMultiplierUnit: 'BASE', tickSize: 0.1, quantityStep: 0.001, quantityUnit: 'BASE',
      fundingIntervalHours: input.fundingInterval ?? 8, expiryAt: null, status: 'TRADING', indexSymbol: null,
      observedAt: now, metadata: {},
    },
    ticker: null,
    funding: input.fundingRate === null ? null : {
      instrumentId: `${input.venue}:PERPETUAL:${symbol}`, venue: input.venue, venueSymbol: symbol,
      rate: input.fundingRate ?? 0.0001, fundingAt: null, nextFundingAt: input.nextFundingAt ?? now + 3_600_000,
      intervalHours: input.fundingInterval ?? 8, knownAt: now,
    },
    openInterest: null, markPrice: null, indexPrice: null, depth: null,
    topOfBook: input.bid === null && input.ask === null ? null : {
      instrumentId: `${input.venue}:PERPETUAL:${symbol}`, venue: input.venue, venueSymbol: symbol,
      bid: input.bid, ask: input.ask, bidSize: 10, askSize: 10, observedAt: input.observedAt ?? now - 100,
    },
    observedAt: now, errors: [],
  }
}

const snapshot = (feeds: VenueInstrumentFeed[], venues = feeds.map((value) => status(value.instrument.venue))): MultiVenueFeedSnapshot => ({
  computedAt: now, venues, feeds,
})

const aligned = buildRelativeValueSnapshot(snapshot([
  feed({ venue: 'BINANCE', bid: 100, ask: 101, fundingRate: 0.0001, fundingInterval: 8 }),
  feed({ venue: 'OKX', bid: 103, ask: 104, fundingRate: 0.0002, fundingInterval: 4 }),
]))
assert.equal(aligned.coverage.computedPairs, 1)
assert.equal(aligned.coverage.executablePairs, 1)
assert.equal(aligned.fairValues[0].price, 102)
const comparison = aligned.comparisons[0]
assert.equal(comparison.rawMidSpread, 3)
assert.ok(Math.abs(comparison.rawMidSpreadPct! - 2.941176470588235) < 1e-12)
assert.equal(comparison.bestDirection?.buyVenue, 'BINANCE')
assert.equal(comparison.bestDirection?.sellVenue, 'OKX')
assert.ok(Math.abs(comparison.bestDirection!.executableSpreadPct! - 1.9801980198019802) < 1e-12)
assert.equal(comparison.funding.differential, null)
assert.equal(comparison.funding.annualizedDifferentialPct, null)
assert.ok(Math.abs(comparison.funding.annualizedPctA! - 10.95) < 1e-12)
assert.ok(Math.abs(comparison.funding.annualizedPctB! - 43.8) < 1e-12)
assert.equal(comparison.funding.windowMismatch, true)
assert.ok(comparison.quality.issues.includes('FUNDING_WINDOW_MISMATCH'))
assert.equal(comparison.quality.status, 'PARTIAL')

const future = buildRelativeValueSnapshot(snapshot([
  feed({ venue: 'BINANCE', bid: 100, ask: 101, observedAt: now + 10_000 }),
  feed({ venue: 'OKX', bid: 103, ask: 102 }),
]))
assert.deepEqual(future.fairValues[0].contributingVenues, [])
assert.equal(future.fairValues[0].price, null)
assert.equal(future.comparisons[0].executableInputs, false)
const expired = feed({ venue: 'BINANCE', bid: 100, ask: 101 })
expired.funding!.knownAt = now - 120_001
const expiredFunding = buildRelativeValueSnapshot(snapshot([expired, feed({ venue: 'OKX', bid: 102, ask: 103 })]))
assert.equal(expiredFunding.comparisons[0].funding.rateA, null)
assert.equal(expiredFunding.comparisons[0].funding.differential, null)

const stale = buildRelativeValueSnapshot(snapshot([
  feed({ venue: 'BINANCE', bid: 100, ask: 101 }),
  feed({ venue: 'OKX', bid: 103, ask: 104, observedAt: now - 20_000 }),
]))
assert.equal(stale.comparisons[0].executableInputs, false)
assert.equal(stale.comparisons[0].quality.status, 'UNUSABLE')
assert.ok(stale.comparisons[0].quality.issues.includes('STALE_QUOTE'))
assert.deepEqual(stale.fairValues[0].contributingVenues, ['BINANCE'])

const stablecoinMismatch = buildRelativeValueSnapshot(snapshot([
  feed({ venue: 'BINANCE', bid: 100, ask: 101 }),
  feed({ venue: 'HYPERLIQUID', bid: 102, ask: 103, quote: 'USDC', settle: 'USDC' }),
]))
assert.equal(stablecoinMismatch.comparisons[0].executableInputs, false)
assert.equal(stablecoinMismatch.comparisons[0].fairValue, null)
assert.equal(stablecoinMismatch.comparisons[0].quality.status, 'PARTIAL')
assert.ok(stablecoinMismatch.comparisons[0].quality.issues.includes('QUOTE_ASSET_MISMATCH'))
assert.ok(stablecoinMismatch.comparisons[0].quality.issues.includes('SETTLE_ASSET_MISMATCH'))

const unknown = buildRelativeValueSnapshot(snapshot([
  feed({ venue: 'BINANCE', bid: 100, ask: 101, fundingRate: null }),
  feed({ venue: 'OKX', bid: null, ask: null, fundingRate: null }),
]))
assert.equal(unknown.comparisons[0].midB, null)
assert.equal(unknown.comparisons[0].funding.rateA, null)
assert.equal(unknown.comparisons[0].funding.rateB, null)
assert.equal(unknown.comparisons[0].funding.differential, null)
assert.equal(unknown.comparisons[0].bestDirection, null)
assert.ok(unknown.comparisons[0].quality.issues.includes('MISSING_TOP_OF_BOOK'))
assert.ok(unknown.comparisons[0].quality.issues.includes('FUNDING_UNAVAILABLE'))

const app = Fastify()
const apiInput = snapshot([
  feed({ venue: 'BINANCE', bid: 100, ask: 101 }),
  feed({ venue: 'OKX', bid: 103, ask: 104 }),
])
await registerRoutes(app, {} as SnapshotService, null, { snapshot: () => apiInput } as MultiVenueFeedManager)
const response = await app.inject({ method: 'GET', url: '/api/relative-value' })
assert.equal(response.statusCode, 200)
const body = response.json()
assert.equal(body.computedAt, now)
assert.equal(body.coverage.computedPairs, 1)
assert.equal(body.comparisons[0].bestDirection.buyVenue, 'BINANCE')
await app.close()

console.log('Relative-value verification passed: bid/ask directions, fair value, funding windows, staleness, mismatch, and null semantics.')
