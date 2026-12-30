import assert from 'node:assert/strict'
import { regimeEvidence } from '../server/domain/regimeEvidence.ts'
import Fastify from 'fastify'
import type { MarketCandle } from '../server/binance/types.ts'
import { registerRoutes } from '../server/api/routes.ts'
import type {
  NormalizedFunding, NormalizedLiquidation, NormalizedOpenInterest,
} from '../server/domain/marketStructure.ts'
import {
  buildMarketStructureState, defaultMarketStructureThresholds,
  type MarketStructureStateBuildInput,
} from '../server/domain/marketStructureState.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'

const interval = 15 * 60_000
const evaluationAt = 1_787_700_000_000
const windowStart = evaluationAt - defaultMarketStructureThresholds.windowMs

function candles(endPrice: number, takerBuyRatio: number): MarketCandle[] {
  return Array.from({ length: 17 }, (_, index) => {
    const close = 100 + (endPrice - 100) * index / 16
    const closeTime = windowStart + index * interval
    const volume = 1_000
    return {
      t: closeTime - interval + 1, closeTime, o: close, h: close, l: close, c: close,
      v: volume, quoteVolume: 100_000, takerBuyBase: volume * takerBuyRatio,
    }
  })
}

function oi(end: number, startAt = windowStart): NormalizedOpenInterest[] {
  return [
    { symbol: 'TESTUSDT', exchangeTimestamp: startAt, intervalStart: startAt - interval + 1,
      intervalEnd: startAt, knownAt: startAt, ingestedAt: startAt, openInterest: 100,
      notionalOpenInterest: null, change: null, changePct: null, normalizedChange: null },
    { symbol: 'TESTUSDT', exchangeTimestamp: evaluationAt, intervalStart: evaluationAt - interval + 1,
      intervalEnd: evaluationAt, knownAt: evaluationAt, ingestedAt: evaluationAt, openInterest: end,
      notionalOpenInterest: null, change: end - 100, changePct: end - 100, normalizedChange: null },
  ]
}

function funding(rate: number): NormalizedFunding[] {
  return [
    { symbol: 'TESTUSDT', exchangeTimestamp: evaluationAt - 8 * 60 * 60_000,
      knownAt: evaluationAt - 8 * 60 * 60_000, ingestedAt: evaluationAt,
      fundingRate: 0.0001, markPrice: 100, rateType: 'Regular' },
    { symbol: 'TESTUSDT', exchangeTimestamp: evaluationAt, knownAt: evaluationAt,
      ingestedAt: evaluationAt, fundingRate: rate, markPrice: 100, rateType: 'Regular' },
  ]
}

function shortLiquidation(notional: number): NormalizedLiquidation {
  return {
    symbol: 'TESTUSDT', exchangeTimestamp: evaluationAt - interval, knownAt: evaluationAt - interval,
    ingestedAt: evaluationAt, side: 'SHORT', quantity: notional / 100, price: 100,
    notional, sourceCompleteness: 'LATEST_PER_SYMBOL_PER_1000MS',
  }
}

function fixture(options: {
  endPrice: number
  endOi: number
  fundingRate: number
  takerBuyRatio: number
  liquidations?: NormalizedLiquidation[]
  liquidationCoverageFrom?: number | null
  openInterest?: NormalizedOpenInterest[]
  evaluatedAt?: number
  fundingHistory?: NormalizedFunding[]
}): MarketStructureStateBuildInput {
  return {
    symbol: 'TESTUSDT', evaluationAt: options.evaluatedAt ?? evaluationAt,
    candles: candles(options.endPrice, options.takerBuyRatio),
    openInterest: options.openInterest ?? oi(options.endOi),
    fundingHistory: options.fundingHistory ?? funding(options.fundingRate), currentFunding: null,
    liquidations: options.liquidations ?? [],
    liquidationCoverageFrom: options.liquidationCoverageFrom === undefined ? windowStart - 1 : options.liquidationCoverageFrom,
  }
}

// Only complete, aligned observations qualify. A falling price alone is insufficient.
for (const side of ['LONG', 'SHORT'] as const) {
  const input = fixture({endPrice: side === 'LONG' ? 96 : 104, endOi: 97, fundingRate: 0.0001, takerBuyRatio: 0.55,
    liquidations: [1,2,3].map(i => ({ ...shortLiquidation(1500), side, exchangeTimestamp: evaluationAt - i * interval }))})
  const result = buildMarketStructureState(input)
  const signals = regimeEvidence([result], evaluationAt, evaluationAt).signals.map(s => s.signal)
  assert.ok(signals.includes(side === 'LONG' ? 'LONG_LIQUIDATION_CASCADE' : 'SHORT_SQUEEZE'))
  assert.equal(signals.includes('DELEVERAGING'), side === 'LONG')
  assert.equal(regimeEvidence([result], evaluationAt - 1, evaluationAt).structureCount, 0)
  assert.equal(regimeEvidence([result], evaluationAt, evaluationAt + 21 * 60_000).structureCount, 0)
  assert.equal(regimeEvidence([buildMarketStructureState({...input, openInterest: []})], evaluationAt, evaluationAt).signals.length, 0)
  assert.equal(regimeEvidence([buildMarketStructureState({...input, liquidationCoverageFrom: windowStart + interval})], evaluationAt, evaluationAt).liquidationCount, 0)
}
const riskRebuild = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55,
}))
assert.equal(riskRebuild.state, 'RISK_REBUILD')
assert.deepEqual(riskRebuild.reasonCodes.slice(0, 4), ['PRICE_RISING', 'OI_RISING', 'FUNDING_CONTROLLED', 'BUY_AGGRESSION'])

const shortCovering = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 98, fundingRate: 0.0002, takerBuyRatio: 0.52,
  liquidations: [shortLiquidation(5_000)],
}))
assert.equal(shortCovering.state, 'SHORT_COVERING')
assert(shortCovering.reasonCodes.includes('SHORT_LIQUIDATIONS_ELEVATED'))

const leveragedChase = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 104, fundingRate: 0.0012, takerBuyRatio: 0.52,
}))
assert.equal(leveragedChase.state, 'LEVERAGED_CHASE')

const failedRecovery = buildMarketStructureState(fixture({
  endPrice: 99.8, endOi: 102, fundingRate: 0.0006, takerBuyRatio: 0.45,
}))
assert.equal(failedRecovery.state, 'FAILED_RECOVERY')

const neutral = buildMarketStructureState(fixture({
  endPrice: 100.6, endOi: 100.5, fundingRate: 0.0002, takerBuyRatio: 0.5,
}))
assert.equal(neutral.state, 'NEUTRAL')
assert.deepEqual(regimeEvidence([riskRebuild, shortCovering, leveragedChase, failedRecovery, neutral],
  evaluationAt, evaluationAt).signals.map(s => s.signal), ['RISK_REBUILD','SHORT_COVERING','LEVERAGED_RALLY','FAILED_RECOVERY'])

const configured = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55,
}), { ...defaultMarketStructureThresholds, priceUpPct: 3 })
assert.equal(configured.state, 'NEUTRAL')

const missingOi = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55, openInterest: [],
}))
assert.equal(missingOi.state, 'INCOMPLETE')
assert(missingOi.dataQuality.missingFields.includes('openInterest.changePct'))

const realZero = buildMarketStructureState(fixture({
  endPrice: 100.6, endOi: 100.5, fundingRate: 0, takerBuyRatio: 0.5,
}))
assert.equal(realZero.funding.rate, 0)
assert.equal(realZero.takerFlow.imbalance, 0)
assert.equal(realZero.liquidations.shortNotional, 0)
assert.equal(realZero.liquidations.count, 0)

const noLiquidationCoverage = buildMarketStructureState(fixture({
  endPrice: 100.6, endOi: 100.5, fundingRate: 0, takerBuyRatio: 0.5,
  liquidationCoverageFrom: null,
}))
assert.equal(noLiquidationCoverage.liquidations.shortNotional, null)
assert.equal(noLiquidationCoverage.liquidations.count, null)

const stale = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55,
  evaluatedAt: evaluationAt + 31 * 60_000,
}))
assert.equal(stale.state, 'INCOMPLETE')
assert(stale.reasonCodes.includes('STALE_PRICE_INPUT'))
assert(stale.reasonCodes.includes('STALE_OI_INPUT'))

const partialLiquidations = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55,
  liquidationCoverageFrom: evaluationAt - 2 * 60 * 60_000,
}))
assert.equal(partialLiquidations.state, 'RISK_REBUILD')
assert.equal(partialLiquidations.dataQuality.liquidationCoverage, 'PARTIAL')
assert.equal(partialLiquidations.liquidations.shortNotional, null)
assert.equal(partialLiquidations.liquidations.observedShortNotional, 0)
assert(partialLiquidations.dataQuality.completeness < riskRebuild.dataQuality.completeness)
assert.equal(partialLiquidations.dataQuality.confidenceMeaning, 'DATA_COMPLETENESS_ONLY')

const midway = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 99.5, fundingRate: 0.0002, takerBuyRatio: 0.55,
  liquidationCoverageFrom: windowStart + interval / 2, liquidations: [shortLiquidation(5000)],
}))
assert.equal(midway.liquidations.observedShortNotional, 5000)
assert.equal(midway.liquidations.observedShortToQuoteVolumePct, null)
assert.equal(midway.state, 'NEUTRAL')

const futureFunding: NormalizedFunding = {
  symbol: 'TESTUSDT', exchangeTimestamp: evaluationAt + 1, knownAt: evaluationAt + 1,
  ingestedAt: evaluationAt + 1, fundingRate: 0.01, markPrice: 100, rateType: 'Regular',
}
const fundingTiming = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55,
  fundingHistory: [...funding(0.0002), futureFunding],
}))
assert.equal(fundingTiming.state, 'RISK_REBUILD')
assert.equal(fundingTiming.funding.rate, 0.0002)
assert.equal(fundingTiming.funding.knownAt, evaluationAt)

const misalignedOi = buildMarketStructureState(fixture({
  endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55,
  openInterest: oi(102, windowStart - 30 * 60_000),
}))
assert.equal(misalignedOi.state, 'INCOMPLETE')
assert.equal(misalignedOi.openInterest.changePct, null)

const original = fixture({ endPrice: 102, endOi: 102, fundingRate: 0.0002, takerBuyRatio: 0.55 })
for (const bars of [original.candles.filter((_, i) => i !== 4), [original.candles[0], original.candles[16]]]) {
  const gap = buildMarketStructureState({ ...original, candles: bars })
  assert.equal(gap.state, 'INCOMPLETE')
  assert.equal(gap.takerFlow.imbalance, null)
  assert(gap.dataQuality.missingFields.includes('takerFlow.window'))
  assert.equal(gap.liquidations.observedQuoteVolume, null)
}
const current = {
  symbol: 'TESTUSDT', exchangeTimestamp: evaluationAt + 1, knownAt: evaluationAt + 100, ingestedAt: evaluationAt + 100,
  lastFundingRate: 0.0003, nextFundingTime: evaluationAt + 3600000, markPrice: 101, indexPrice: 101,
  fundingIntervalHours: 1, adjustedCap: null, adjustedFloor: null,
}
const nearBoundary = {
  ...original, currentFunding: current,
  openInterest: original.openInterest.map((row) => ({
    ...row, exchangeTimestamp: row.exchangeTimestamp + 1, knownAt: row.knownAt + 1, ingestedAt: evaluationAt + 100,
  })),
}
const before = buildMarketStructureState(nearBoundary)
assert.equal(before.funding.source, 'HISTORY')
assert.equal(before.openInterest.changePct, null)
const after = buildMarketStructureState({ ...nearBoundary, evaluationAt: evaluationAt + 5_000 })
assert.equal(after.window.endAt, evaluationAt)
assert.equal(after.funding.source, 'CURRENT')
assert.equal(after.funding.knownAt, current.knownAt)
assert.equal(after.openInterest.changePct, 2)
assert.equal(after.state, 'RISK_REBUILD')
const staleFunding = buildMarketStructureState({ ...nearBoundary, evaluationAt: evaluationAt + 60_010,
  currentFundingStaleAfterMs: 60_000 })
assert.equal(staleFunding.state, 'INCOMPLETE')
assert(staleFunding.reasonCodes.includes('STALE_FUNDING_INPUT'))

const market = {
  computedAt: evaluationAt,
  coverage: { requested: 1, computed: 1, complete: 1, incomplete: 0, averageCompleteness: 1 },
  stateCounts: { RISK_REBUILD: 1, SHORT_COVERING: 0, LEVERAGED_CHASE: 0, FAILED_RECOVERY: 0, NEUTRAL: 0, INCOMPLETE: 0 },
  thresholds: defaultMarketStructureThresholds,
  confidenceMeaning: 'DATA_COMPLETENESS_ONLY' as const,
  rows: [riskRebuild],
}
const rawSymbol = {
  symbol: 'TESTUSDT', openInterest: [], fundingHistory: [], currentFunding: null,
  liquidations: { historicalCoverageFrom: windowStart - 1, raw: [], aggregate1m: [], aggregate15m: [] },
  takerFlow: null, state: riskRebuild,
}
const app = Fastify({ logger: false })
const service = {
  getMarketStructureMarket: () => market,
  getMarketStructureSymbol: () => rawSymbol,
  getMarketStructureStatus: () => ({ lastOiSuccessAt: evaluationAt, lastFundingSuccessAt: evaluationAt, lastLiquidationAt: null }),
  status: () => ({ ok: true }),
  isInitialized: () => true,
  getActiveEvent: () => null,
} as unknown as SnapshotService
await registerRoutes(app, service)
const marketResponse = await app.inject({ method: 'GET', url: '/api/market-structure' })
assert.equal(marketResponse.statusCode, 200)
assert.equal(marketResponse.json().data.stateCounts.RISK_REBUILD, 1)
const symbolResponse = await app.inject({ method: 'GET', url: '/api/market-structure/testusdt' })
assert.equal(symbolResponse.statusCode, 200)
assert.equal(symbolResponse.json().data.state.state, 'RISK_REBUILD')
assert.equal(symbolResponse.json().data.state.dataQuality.confidenceMeaning, 'DATA_COMPLETENESS_ONLY')
await app.close()

console.log('✓ deterministic market-structure states, alignment, quality, and APIs verified')
