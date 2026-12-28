import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { registerRoutes } from '../server/api/routes.ts'
import type { OpportunityService } from '../server/services/opportunityService.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'
import type { VenueId } from '../server/storage/types.ts'
import type { MultiVenueFeedManager, MultiVenueFeedSnapshot, VenueInstrumentFeed } from '../server/venues/feedManager.ts'
import type { NormalizedInstrument } from '../server/venues/types.ts'

const now = 1_700_000_000_000
const instrument = (venue: VenueId): NormalizedInstrument => ({
  id: `${venue}:PERPETUAL:BTCUSDT`, canonicalId: 'BTC:USDT:USDT:PERPETUAL:NONE', venue, venueSymbol: 'BTCUSDT',
  base: 'BTC', quote: 'USDT', settle: 'USDT', marketType: 'PERPETUAL', contractType: 'LINEAR',
  contractMultiplier: 1, contractMultiplierUnit: 'BASE', tickSize: 0.1, quantityStep: 0.001,
  quantityUnit: 'BASE', fundingIntervalHours: 8, expiryAt: null, status: 'TRADING', indexSymbol: null,
  observedAt: now, metadata: {},
})
const feed = (venue: VenueId, bid: number, ask: number): VenueInstrumentFeed => {
  const value = instrument(venue)
  return {
    instrument: value, ticker: null,
    funding: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, rate: 0.0001, fundingAt: now, nextFundingAt: now + 8 * 3_600_000, intervalHours: 8, knownAt: now },
    openInterest: null, markPrice: null, indexPrice: null, depth: null,
    topOfBook: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, bid, ask, bidSize: 1, askSize: 1, observedAt: now },
    observedAt: now, errors: [],
  }
}
const rows = [feed('BINANCE', 100, 101), feed('OKX', 102, 103)]
const feedSnapshot: MultiVenueFeedSnapshot = {
  computedAt: now,
  venues: rows.map((row) => ({
    venue: row.instrument.venue,
    health: { venue: row.instrument.venue, state: 'CONNECTED', observedAt: now, lastSuccessfulAt: now, latencyMs: 1, error: null },
    failureCount: 0, instrumentsDiscovered: 1, instrumentsTracked: 1,
    restLastSuccessfulAt: now, streamLastMessageAt: now, reconnectAttempt: 0,
  })),
  feeds: rows,
}
const manager = {
  snapshot: () => feedSnapshot,
  instruments: (venue?: VenueId) => rows.map((row) => row.instrument).filter((row) => !venue || row.venue === venue),
  capabilities: () => ({ BINANCE: { TICKER: 'SUPPORTED' }, OKX: { TICKER: 'SUPPORTED' } }),
} as MultiVenueFeedManager

const structure = {
  symbol: 'BTCUSDT',
  openInterest: [{ knownAt: now, openInterest: 100 }],
  fundingHistory: [{ knownAt: now, fundingRate: 0.0001 }],
  currentFunding: { knownAt: now, lastFundingRate: 0.0001 },
  liquidations: { historicalCoverageFrom: now - 60_000, raw: [], aggregate1m: [], aggregate15m: [] },
  takerFlow: { knownAt: now, takerBuyBase: 1, takerSellBase: 1, takerBuyRatio: 0.5, takerImbalance: 0 },
  state: { evaluatedAt: now },
}
const service = {
  status: () => ({ ok: true, ready: true, modelReady: false, building: false, lastError: null, computedAt: now,
    universe: { discovered: 2, loaded: 2, failed: 0, requests: 2 }, noEventCandidate: null }),
  getMarketStructureStatus: () => ({ selectedSymbols: 1 }),
  getMarketStructureSymbol: () => structure,
} as unknown as SnapshotService

const opportunitySnapshot = {
  computedAt: now, stale: false,
  coverage: { relativePairs: 1, crossExchange: 1, actionable: 0, funding: 1, basis: 2 },
  crossExchange: [{ id: 'CROSS:BTC:BINANCE:OKX', kind: 'CROSS_EXCHANGE', classification: 'THEORETICAL' }],
  funding: [{ id: 'FUNDING:BTC:BINANCE:OKX', kind: 'FUNDING', classification: 'THEORETICAL' }],
  basis: [{ id: 'BASIS:BTC:BINANCE', kind: 'BASIS', classification: 'THEORETICAL' }],
}
const opportunities = {
  status: () => ({ running: true, computedAt: now, stale: false, coverage: opportunitySnapshot.coverage }),
  snapshot: () => opportunitySnapshot,
  list: (kind: string) => kind === 'CROSS_EXCHANGE' ? opportunitySnapshot.crossExchange : kind === 'FUNDING' ? opportunitySnapshot.funding : opportunitySnapshot.basis,
} as unknown as OpportunityService

const app = Fastify()
await registerRoutes(app, service, null, manager, opportunities)

const version = await app.inject({ method: 'GET', url: '/api/version' })
assert.equal(version.statusCode, 200)
assert.deepEqual(version.json(), {
  softwareVersion: JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
  apiVersion: 1, modelVersion: 'recovery-1', schemaVersion: null,
})
const health = await app.inject({ method: 'GET', url: '/api/health' })
assert.equal(health.statusCode, 200)
assert.equal(health.json().venues.length, 2)
assert.equal(health.json().opportunities.running, true)
assert.equal((await app.inject({ method: 'GET', url: '/api/system/health' })).statusCode, 200)
const quality = await app.inject({ method: 'GET', url: '/api/data-quality' })
assert.equal(quality.statusCode, 200)
assert.equal(quality.json().semantics.unavailableEncoding, 'NULL')
assert.equal(quality.json().coverage.venuesConfigured, 2)
const venueQuality = await app.inject({ method: 'GET', url: '/api/data-quality/BINANCE' })
assert.equal(venueQuality.statusCode, 200)
assert.equal(venueQuality.json().venue.venue, 'BINANCE')

const venues = await app.inject({ method: 'GET', url: '/api/venues' })
assert.equal(venues.statusCode, 200)
assert.equal(venues.json().data.health.length, 2)
assert.equal(venues.json().data.capabilities.BINANCE.TICKER, 'SUPPORTED')
const venueHealth = await app.inject({ method: 'GET', url: '/api/venues/binance/health' })
assert.equal(venueHealth.statusCode, 200)
assert.equal(venueHealth.json().data.venue, 'BINANCE')
assert.equal((await app.inject({ method: 'GET', url: '/api/venues/nope/health' })).json().error.code, 'INVALID_VENUE')

const instruments = await app.inject({ method: 'GET', url: '/api/instruments?venue=binance&base=btc&limit=1&offset=0' })
assert.equal(instruments.statusCode, 200)
assert.equal(instruments.json().data.matched, 1)
assert.equal(instruments.json().data.rows[0].venue, 'BINANCE')
assert.equal((await app.inject({ method: 'GET', url: '/api/instruments?limit=bad' })).json().error.code, 'INVALID_PAGINATION')
assert.equal((await app.inject({ method: 'GET', url: '/api/venues/OKX/instruments' })).json().data.rows.length, 1)

const relative = await app.inject({ method: 'GET', url: '/api/relative-value/BTC' })
assert.equal(relative.statusCode, 200)
assert.equal(relative.json().comparisons.length, 1)
assert.equal((await app.inject({ method: 'GET', url: '/api/relative-value/ETH' })).statusCode, 404)

for (const resource of ['open-interest', 'funding', 'liquidations', 'taker-flow']) {
  const response = await app.inject({ method: 'GET', url: `/api/market-structure/BTCUSDT/${resource}` })
  assert.equal(response.statusCode, 200, resource)
  assert.equal(response.json().computedAt, now)
  assert.ok(response.json().coverage)
  assert.ok(response.json().quality)
}
const liquidation = await app.inject({ method: 'GET', url: '/api/market-structure/BTCUSDT/liquidations' })
assert.equal(liquidation.json().data.raw.length, 0)
assert.equal(liquidation.json().quality.observedZero, true)

const allOpportunities = await app.inject({ method: 'GET', url: '/api/opportunities' })
assert.equal(allOpportunities.statusCode, 200)
assert.equal(allOpportunities.json().coverage.crossExchange, 1)
const arbitrage = await app.inject({ method: 'GET', url: '/api/arbitrage/cross-exchange' })
assert.equal(arbitrage.statusCode, 200)
assert.equal(arbitrage.json().coverage.crossExchange, 1)
assert.equal(arbitrage.json().quality.classificationMeaning, 'EXECUTABLE_INPUT_QUALITY_NOT_GUARANTEED_PROFIT')

await app.close()
console.log('API completion verification passed: health, venues, instruments, structure resources, relative value, and opportunities.')
