import assert from 'node:assert/strict'
import { buildDataQualitySnapshot } from '../server/domain/dataQuality.ts'
import { scanOpportunities, opportunityScannerConfigFromEnv } from '../server/domain/opportunityScanner.ts'
import { buildRelativeValueSnapshot } from '../server/domain/relativeValue.ts'
import type { VenueId } from '../server/storage/types.ts'
import type { MultiVenueFeedSnapshot, VenueInstrumentFeed } from '../server/venues/feedManager.ts'
import type { NormalizedInstrument, VenueCapability, CapabilitySupport } from '../server/venues/types.ts'

const now = 1_700_000_000_000
const instrument = (venue: VenueId): NormalizedInstrument => ({
  id: `${venue}:PERPETUAL:BTCUSDT`, canonicalId: 'BTC:USDT:USDT:PERPETUAL:NONE', venue, venueSymbol: 'BTCUSDT',
  base: 'BTC', quote: 'USDT', settle: 'USDT', marketType: 'PERPETUAL', contractType: 'LINEAR',
  contractMultiplier: 1, contractMultiplierUnit: 'BASE', tickSize: 0.1, quantityStep: 0.001,
  quantityUnit: 'BASE', fundingIntervalHours: 8, expiryAt: null, status: 'TRADING', indexSymbol: null, observedAt: now, metadata: {},
})
const feed = (venue: VenueId, observedAt: number, realZero: boolean): VenueInstrumentFeed => {
  const value = instrument(venue)
  return {
    instrument: value,
    ticker: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, last: realZero ? 0 : 100, bid: 100, ask: 101, bidSize: 1, askSize: 1, volume24h: realZero ? 0 : 10, volumeUnit: 'BASE', quoteVolume24h: null, observedAt: now },
    funding: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, rate: realZero ? 0 : 0.0001, fundingAt: null, nextFundingAt: null, intervalHours: 8, knownAt: now },
    openInterest: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, contracts: null, base: realZero ? 0 : 10, quote: null, raw: realZero ? 0 : 10, rawUnit: 'BASE', knownAt: now },
    markPrice: null,
    indexPrice: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, kind: 'INDEX', price: 100, knownAt: now - 130_000 },
    depth: null,
    topOfBook: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, bid: 100, ask: 101, bidSize: 1, askSize: 1, observedAt },
    observedAt: now, errors: venue === 'OKX' ? ['fixture timeout'] : [],
  }
}
const rows = [feed('BINANCE', now, true), feed('OKX', now + 10_000, false)]
const feeds: MultiVenueFeedSnapshot = {
  computedAt: now,
  venues: [
    { venue: 'BINANCE', health: { venue: 'BINANCE', state: 'CONNECTED', observedAt: now, lastSuccessfulAt: now, latencyMs: 1, error: null }, failureCount: 0, instrumentsDiscovered: 10, instrumentsTracked: 1, restLastSuccessfulAt: now, streamLastMessageAt: now, reconnectAttempt: 0 },
    { venue: 'OKX', health: { venue: 'OKX', state: 'DEGRADED', observedAt: now, lastSuccessfulAt: now - 130_000, latencyMs: null, error: 'fixture timeout' }, failureCount: 1, instrumentsDiscovered: 20, instrumentsTracked: 1, restLastSuccessfulAt: now - 130_000, streamLastMessageAt: now, reconnectAttempt: 1 },
  ],
  feeds: rows,
}
const capabilityNames: VenueCapability[] = ['INSTRUMENTS', 'TICKER', 'TOP_OF_BOOK', 'FUNDING', 'OPEN_INTEREST', 'MARK_PRICE', 'INDEX_PRICE', 'DEPTH', 'HEALTH']
const capability = Object.fromEntries(capabilityNames.map((name) => [name, 'SUPPORTED'])) as Record<VenueCapability, CapabilitySupport>
const relative = buildRelativeValueSnapshot(feeds)
assert.ok(relative.comparisons[0].quality.issues.includes('FUTURE_TIMESTAMP'))
assert.equal(relative.comparisons[0].executableInputs, false)
const opportunities = scanOpportunities(relative, feeds, opportunityScannerConfigFromEnv({}))
assert.ok(opportunities.crossExchange[0].riskFlags.includes('FUTURE_TIMESTAMP'))
const quality = buildDataQualitySnapshot({
  feeds, capabilities: { BINANCE: capability, OKX: capability }, relative, opportunities,
  liquidationCoverageFrom: now - 60_000,
})
assert.equal(quality.status, 'DEGRADED')
assert.equal(quality.coverage.venuesConfigured, 2)
assert.equal(quality.coverage.venuesConnected, 1)
assert.equal(quality.coverage.instrumentsDiscovered, 30)
assert.equal(quality.alignment.futureTimestampPairs, 1)
assert.equal(quality.historicalCoverage.binanceLiquidations.liveCoverageFrom, now - 60_000)
const binance = quality.instruments.find((row) => row.venue === 'BINANCE')!
assert.ok(binance.measuredZeroFields.includes('funding.rate'))
assert.ok(binance.measuredZeroFields.includes('openInterest.raw'))
assert.equal(binance.fields.funding.available, true)
assert.equal(binance.fields.openInterest.available, true)
assert.equal(binance.fields.markPrice.state, 'MISSING')
assert.ok(binance.missingFields.includes('markPrice'))
assert.equal(binance.fields.indexPrice.state, 'STALE')
const okx = quality.instruments.find((row) => row.venue === 'OKX')!
assert.equal(okx.fields.topOfBook.state, 'FUTURE_TIMESTAMP')
assert.deepEqual(okx.requestErrors, ['fixture timeout'])
assert.deepEqual(quality.semantics, {
  unavailableEncoding: 'NULL', measuredZeroEncoding: '0', confidenceMeaning: 'DATA_COMPLETENESS_ONLY',
})

const synced = structuredClone(feeds)
synced.feeds[1].topOfBook!.observedAt = now
synced.feeds[0].ticker!.observedAt = Number.NaN
const syncedQuality = buildDataQualitySnapshot({
  feeds: synced, capabilities: {}, relative: buildRelativeValueSnapshot(synced), opportunities, liquidationCoverageFrom: null,
})
assert.equal(syncedQuality.alignment.maxObservedSkewMs, 0, 'zero clock skew is measured, not missing')
assert.equal(syncedQuality.instruments[0].fields.ticker.state, 'MISSING')

const empty = buildDataQualitySnapshot({
  feeds: { computedAt: now, venues: [], feeds: [] }, capabilities: {},
  relative: { computedAt: now, stale: true, coverage: { perpetualFeeds: 0, assets: 0, possiblePairs: 0, computedPairs: 0, executablePairs: 0 }, fairValues: [], comparisons: [] },
  opportunities: { computedAt: now, stale: true, coverage: { relativePairs: 0, crossExchange: 0, actionable: 0, funding: 0, basis: 0 }, crossExchange: [], funding: [], basis: [] },
  liquidationCoverageFrom: null,
})
assert.equal(empty.status, 'UNAVAILABLE')
assert.equal(empty.coverage.fieldsExpected, 0)

console.log('Data-quality verification passed: freshness, future clocks, failures, coverage, history, zero, and null semantics.')
