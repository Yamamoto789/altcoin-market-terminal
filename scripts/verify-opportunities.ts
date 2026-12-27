import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { registerRoutes } from '../server/api/routes.ts'
import { estimateDepthExecution } from '../server/domain/depthModel.ts'
import { opportunityScannerConfigFromEnv, scanOpportunities } from '../server/domain/opportunityScanner.ts'
import { buildRelativeValueSnapshot } from '../server/domain/relativeValue.ts'
import { OpportunityService } from '../server/services/opportunityService.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'
import type { StorageRepositories, VenueId } from '../server/storage/types.ts'
import type { MultiVenueFeedManager, MultiVenueFeedSnapshot, VenueFeedStatus, VenueInstrumentFeed } from '../server/venues/feedManager.ts'
import type { NormalizedDepth, NormalizedInstrument } from '../server/venues/types.ts'

const now = 1_700_000_000_000

const instrument = (
  venue: VenueId,
  quantityUnit: NormalizedInstrument['quantityUnit'] = 'BASE',
  multiplier: number | null = 1,
  multiplierUnit: NormalizedInstrument['contractMultiplierUnit'] = 'BASE',
): NormalizedInstrument => ({
  id: `${venue}:PERPETUAL:BTCUSDT`, canonicalId: 'BTC:USDT:USDT:PERPETUAL:NONE', venue, venueSymbol: 'BTCUSDT',
  base: 'BTC', quote: 'USDT', settle: 'USDT', marketType: 'PERPETUAL', contractType: 'LINEAR',
  contractMultiplier: multiplier, contractMultiplierUnit: multiplierUnit, tickSize: 0.1, quantityStep: 0.001,
  quantityUnit, fundingIntervalHours: 8, expiryAt: null, status: 'TRADING', indexSymbol: null, observedAt: now, metadata: {},
})

const depth = (value: NormalizedInstrument, bid = 100, ask = 101, quantity = 20, knownAt = now): NormalizedDepth => ({
  instrumentId: value.id, venue: value.venue, venueSymbol: value.venueSymbol,
  bids: [{ price: bid, quantity, quantityUnit: value.quantityUnit }],
  asks: [{ price: ask, quantity, quantityUnit: value.quantityUnit }],
  sequence: '1', knownAt,
})

const baseInstrument = instrument('BINANCE')
const twoLevelDepth: NormalizedDepth = {
  ...depth(baseInstrument),
  asks: [{ price: 100, quantity: 5, quantityUnit: 'BASE' }, { price: 101, quantity: 10, quantityUnit: 'BASE' }],
}
const buy = estimateDepthExecution(baseInstrument, twoLevelDepth, 'BUY', 1_000)
assert.equal(buy.sufficientLiquidity, true)
assert.equal(buy.levelsConsumed, 2)
assert.ok(Math.abs(buy.baseQuantity - (5 + 500 / 101)) < 1e-12)
assert.ok(buy.vwap! > 100 && buy.vwap! < 101)
assert.ok(buy.slippagePct! > 0)
const insufficient = estimateDepthExecution(baseInstrument, twoLevelDepth, 'BUY', 2_000)
assert.equal(insufficient.sufficientLiquidity, false)
assert.equal(insufficient.capacityNotional, 1_510)
assert.equal(insufficient.executedNotional, 1_510)

const baseContract = instrument('OKX', 'CONTRACTS', 0.01, 'BASE')
assert.equal(estimateDepthExecution(baseContract, depth(baseContract, 100, 101, 100), 'SELL', 100).capacityNotional, 100)
const quoteContract = instrument('OKX', 'CONTRACTS', 100, 'QUOTE')
assert.equal(estimateDepthExecution(quoteContract, depth(quoteContract, 100, 101, 2), 'SELL', 200).capacityNotional, 200)
const unknownContract = instrument('OKX', 'CONTRACTS', null, null)
assert.equal(estimateDepthExecution(unknownContract, depth(unknownContract), 'BUY', 1_000).capacityNotional, 0)

const venueStatus = (venue: VenueId): VenueFeedStatus => ({
  venue, health: { venue, state: 'CONNECTED', observedAt: now, lastSuccessfulAt: now, latencyMs: 1, error: null },
  failureCount: 0, instrumentsDiscovered: 1, instrumentsTracked: 1, restLastSuccessfulAt: now, streamLastMessageAt: now, reconnectAttempt: 0,
})

const feed = (venue: VenueId, bid: number, ask: number, quantity = 20, depthKnownAt = now): VenueInstrumentFeed => {
  const value = instrument(venue)
  return {
    instrument: value,
    ticker: null,
    funding: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, rate: venue === 'BINANCE' ? 0.0001 : 0.0002, fundingAt: now, nextFundingAt: now + 8 * 3_600_000, intervalHours: 8, knownAt: now },
    openInterest: null, markPrice: null, indexPrice: null,
    depth: depth(value, bid, ask, quantity, depthKnownAt),
    topOfBook: { instrumentId: value.id, venue, venueSymbol: value.venueSymbol, bid, ask, bidSize: quantity, askSize: quantity, observedAt: now },
    observedAt: now, errors: [],
  }
}

const feeds = (rows: VenueInstrumentFeed[]): MultiVenueFeedSnapshot => ({
  computedAt: now, venues: rows.map((row) => venueStatus(row.instrument.venue)), feeds: rows,
})
const market = feeds([feed('BINANCE', 100, 101), feed('OKX', 103, 104)])
const relative = buildRelativeValueSnapshot(market)

const unknownFees = scanOpportunities(relative, market, opportunityScannerConfigFromEnv({}))
assert.equal(unknownFees.crossExchange[0].classification, 'THEORETICAL')
assert.equal(unknownFees.crossExchange[0].feePct.total, null)
assert.equal(unknownFees.crossExchange[0].netEdgePct, null)
assert.ok(unknownFees.crossExchange[0].riskFlags.includes('FEE_UNKNOWN'))
assert.equal(unknownFees.funding[0].classification, 'THEORETICAL')
assert.ok(unknownFees.funding[0].riskFlags.includes('EXIT_COST_NOT_MODELED'))
assert.ok(unknownFees.basis.every((row) => row.referenceExecutable === false))

const configured = opportunityScannerConfigFromEnv({
  VENUE_TAKER_FEE_BPS_BINANCE: '1', VENUE_TAKER_FEE_BPS_OKX: '1',
  OPPORTUNITY_NOTIONALS_USD: '1000,5000', OPPORTUNITY_TARGET_NOTIONAL_USD: '1000',
})
const actionable = scanOpportunities(relative, market, configured)
const row = actionable.crossExchange[0]
assert.equal(row.classification, 'ACTIONABLE')
assert.equal(row.direction.buyVenue, 'BINANCE')
assert.equal(row.direction.sellVenue, 'OKX')
const totalFee = 0.01 + 0.01 * 103 / 101
assert.ok(Math.abs(row.feePct.total! - totalFee) < 1e-12)
assert.ok(Math.abs(row.depth[0].sell.baseQuantity - row.depth[0].buy.baseQuantity) < 1e-12)
assert.equal(row.expectedSlippagePct, 0)
assert.ok(Math.abs(row.entryNetEdgePct! - (100 * 2 / 101 - totalFee)) < 1e-12)
const exitBid = 100 * 102 / 100.5
const exitAsk = 104 * 102 / 103.5
assert.equal(row.roundTrip?.fundingCostPct, 0)
assert.ok(Math.abs(row.netEdgePct! - (row.entryNetEdgePct! - ((exitAsk - exitBid) * 100 + (exitBid + exitAsk) * 0.01) / 101)) < 1e-10)
assert.ok(Math.abs(row.roundTrip!.failedHedgeLossPct! - (100 + 207 * 0.01) / 101) < 1e-10)
const scenario = (minutes: number) => scanOpportunities(relative, market, { ...configured, holdingMinutes: minutes }).crossExchange[0]
assert.ok(Math.abs(scenario(480).roundTrip!.fundingCostPct! + 0.01 * 102 / 101) < 1e-10)
assert.equal(scenario(960).netEdgePct, null)
assert.equal(scenario(960).classification, 'THEORETICAL')
const staggered = feeds([feed('BINANCE', 103, 104), feed('OKX', 100, 101)])
staggered.feeds[1].funding!.nextFundingAt = now + 60 * 60_000
const onePayment = scanOpportunities(buildRelativeValueSnapshot(staggered), staggered, configured).crossExchange[0]
assert.equal(onePayment.direction.buyVenue, 'OKX')
assert.ok(Math.abs(onePayment.roundTrip!.fundingCostPct! - 0.02 * 102 / 101) < 1e-10)
assert.ok(onePayment.riskFlags.includes('FUNDING_WINDOW_MISMATCH'))
staggered.feeds[1].funding = null
const missingSchedule = buildRelativeValueSnapshot(staggered)
assert.equal(scanOpportunities(missingSchedule, staggered, configured).crossExchange[0].netEdgePct, null)
assert.equal(scanOpportunities(missingSchedule, staggered, { ...configured, holdingMinutes: 0 }).crossExchange[0].roundTrip?.fundingCostPct, 0)
const exitThin = structuredClone(market)
exitThin.feeds[0].depth!.bids[0].quantity = 0.1
const noExit = scanOpportunities(buildRelativeValueSnapshot(exitThin), exitThin, configured).crossExchange[0]
assert.ok(noExit.entryNetEdgePct! > 0 && noExit.netEdgePct === null)
assert.ok(noExit.riskFlags.includes('EXIT_DEPTH_INSUFFICIENT'))
assert.equal(noExit.classification, 'THEORETICAL')
const narrow = feeds([feed('BINANCE', 100, 101), feed('OKX', 101.5, 102.5)])
const unprofitable = scanOpportunities(buildRelativeValueSnapshot(narrow), narrow, configured).crossExchange[0]
assert.ok(unprofitable.entryNetEdgePct! > 0 && unprofitable.netEdgePct! < 0)
assert.equal(unprofitable.classification, 'THEORETICAL')
assert.equal(actionable.coverage.actionable, 1)

const shallowMarket = feeds([feed('BINANCE', 100, 101, 1), feed('OKX', 103, 104, 1)])
const shallow = scanOpportunities(buildRelativeValueSnapshot(shallowMarket), shallowMarket, configured)
assert.equal(shallow.crossExchange[0].classification, 'THEORETICAL')
assert.ok(shallow.crossExchange[0].riskFlags.includes('INSUFFICIENT_LIQUIDITY'))

const hedgeShortfall = feeds([feed('BINANCE', 100, 101), feed('OKX', 103, 104, 9.8)])
const hedge = scanOpportunities(buildRelativeValueSnapshot(hedgeShortfall), hedgeShortfall, configured).crossExchange[0]
assert.ok(hedge.depth[0].sell.capacityNotional > 1_000)
assert.equal(hedge.classification, 'THEORETICAL', 'enough quote value but insufficient hedge quantity')
assert.equal(hedge.netEdgePct, null)
assert.ok(Math.abs(hedge.availableDepth! - 9.8 * 101) < 1e-10)
const divergent = structuredClone(market)
divergent.feeds[0].depth = depth(divergent.feeds[0].instrument, 109, 110)
divergent.feeds[1].depth = depth(divergent.feeds[1].instrument, 90, 91)
const actual = scanOpportunities(buildRelativeValueSnapshot(divergent), divergent, configured).crossExchange[0]
assert.equal(actual.classification, 'THEORETICAL')
assert.ok(actual.grossEdgePct! > 0 && actual.netEdgePct! < -18)
const multiLevel = structuredClone(market)
multiLevel.feeds[1].depth!.bids = [
  { price: 103, quantity: 1, quantityUnit: 'BASE' },
  { price: 100, quantity: 20, quantityUnit: 'BASE' },
]
const matched = scanOpportunities(buildRelativeValueSnapshot(multiLevel), multiLevel, configured).crossExchange[0]
const proceeds = 103 + (1_000 / 101 - 1) * 100
assert.ok(Math.abs(matched.entryNetEdgePct! - ((proceeds - 1_000) / 10 - 0.01 * (1 + proceeds / 1_000))) < 1e-10)
assert.equal(matched.classification, 'THEORETICAL')
for (const [time, flag] of [[now + 1, 'FUTURE_TIMESTAMP'], [now - 6_000, 'DEPTH_TIME_SKEW'], [NaN, 'DEPTH_STALE']] as const) {
  const shifted = structuredClone(market)
  shifted.feeds[1].depth!.knownAt = time
  const classified = scanOpportunities(buildRelativeValueSnapshot(shifted), shifted, configured).crossExchange[0]
  assert.equal(classified.classification, 'THEORETICAL')
  assert.equal(classified.dataFresh, false)
  assert.ok(classified.riskFlags.includes(flag))
}
for (const interval of [null, 4, 0]) {
  const mismatched = structuredClone(market)
  mismatched.feeds[1].funding!.intervalHours = interval
  const result = scanOpportunities(buildRelativeValueSnapshot(mismatched), mismatched, configured)
  assert.equal(result.crossExchange[0].funding.differential, null)
  assert.equal(result.funding[0].longVenue, null)
  assert.equal(result.funding[0].shortVenue, null)
  assert.equal(result.funding[0].fundingDifferential, null)
}

const staleDepthMarket = feeds([feed('BINANCE', 100, 101, 20, now - 100_000), feed('OKX', 103, 104, 20)])
const staleDepth = scanOpportunities(buildRelativeValueSnapshot(staleDepthMarket), staleDepthMarket, configured)
assert.equal(staleDepth.crossExchange[0].classification, 'THEORETICAL')
assert.ok(staleDepth.crossExchange[0].riskFlags.includes('DEPTH_STALE'))

const persisted: unknown[] = []
const alertEvents: unknown[] = []
const storage = {
  opportunities: { save: (value: unknown) => persisted.push(value) },
  alerts: {
    listRules: () => [{
      id: 'opportunity-alert', type: 'CROSS_EXCHANGE_OPPORTUNITY', enabled: true, symbol: null, venue: null,
      parameters: { netEdgePctGte: 0.5 }, createdAt: now - 1, updatedAt: now - 1,
    }],
    recordEvent: (value: unknown) => alertEvents.push(value),
  },
} as unknown as StorageRepositories
const manager = { snapshot: () => market } as MultiVenueFeedManager
const service = new OpportunityService(manager, storage, configured, 60_000)
service.rebuild()
assert.ok(persisted.length >= 4)
const persistedOnce = persisted.length
service.rebuild()
assert.equal(persisted.length, persistedOnce, 'unchanged opportunities should not rewrite durable state')
assert.equal(alertEvents.length, 1, 'opportunity alert should fire once on threshold crossing')

for (let cycle = 0; cycle < 60; cycle++) {
  manager.snapshot = () => staleDepthMarket
  service.rebuild()
  manager.snapshot = () => market
  service.rebuild()
}
assert.equal(alertEvents.length, 1, 'unknown depth does not reset a crossed threshold')
manager.snapshot = () => narrow
service.rebuild()
manager.snapshot = () => market
service.rebuild()
assert.equal(alertEvents.length, 2, 'a measured drop and fresh crossing must rearm the alert')

const app = Fastify()
await registerRoutes(app, {} as SnapshotService, null, manager, service)
const crossResponse = await app.inject({ method: 'GET', url: '/api/arbitrage/CROSS_EXCHANGE' })
assert.equal(crossResponse.statusCode, 200)
assert.equal(crossResponse.json().data[0].classification, 'ACTIONABLE')
const fundingResponse = await app.inject({ method: 'GET', url: '/api/arbitrage/funding' })
assert.equal(fundingResponse.statusCode, 200)
assert.equal(fundingResponse.json().data[0].classification, 'THEORETICAL')
const invalidResponse = await app.inject({ method: 'GET', url: '/api/arbitrage/unknown' })
assert.equal(invalidResponse.statusCode, 400)
await app.close()
manager.snapshot = () => { throw new Error('snapshot unavailable') }
service.rebuild()
assert.equal(service.snapshot().stale, true)
assert.equal(service.snapshot().coverage.actionable, 0)
assert.deepEqual(service.list('CROSS_EXCHANGE'), [])

console.log('Opportunity verification passed: depth units/VWAP/capacity, fees, classifications, risk flags, persistence, and API.')
