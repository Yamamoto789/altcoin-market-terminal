import assert from 'node:assert/strict'
import type { BinanceSymbol, MarketCandle } from '../server/binance/types.ts'
import type {
  NormalizedFunding, NormalizedLiquidation, NormalizedOpenInterest,
} from '../server/domain/marketStructure.ts'
import { defaultMarketStructureThresholds } from '../server/domain/marketStructureState.ts'
import {
  buildResearchV2CoverageReport, buildResearchV2Feature, buildResearchV2PointInTimeUniverses,
  type ResearchV2EventUniverse, type ResearchV2SymbolSeries,
} from '../server/research/v2/marketStructureResearch.ts'

const interval = 15 * 60_000
const evaluationAt = 1_787_700_000_000
const windowStart = evaluationAt - defaultMarketStructureThresholds.windowMs

const candles: MarketCandle[] = Array.from({ length: 17 }, (_, index) => {
  const closeTime = windowStart + index * interval
  const close = 100 + 2 * index / 16
  return {
    t: closeTime - interval + 1, closeTime, o: close, h: close, l: close, c: close,
    v: 1_000, quoteVolume: 100_000, takerBuyBase: 550,
  }
})
const oi = (knownAt: number, value: number): NormalizedOpenInterest => ({
  symbol: 'TESTUSDT', exchangeTimestamp: knownAt, intervalStart: knownAt - interval + 1,
  intervalEnd: knownAt, knownAt, ingestedAt: knownAt, openInterest: value,
  notionalOpenInterest: null, change: null, changePct: null, normalizedChange: null,
})
const funding = (knownAt: number, rate: number): NormalizedFunding => ({
  symbol: 'TESTUSDT', exchangeTimestamp: knownAt, knownAt, ingestedAt: knownAt,
  fundingRate: rate, markPrice: 100, rateType: 'Regular',
})
const liquidation: NormalizedLiquidation = {
  symbol: 'TESTUSDT', exchangeTimestamp: evaluationAt - interval, knownAt: evaluationAt - interval,
  ingestedAt: evaluationAt, side: 'SHORT', quantity: 50, price: 100, notional: 5_000,
  sourceCompleteness: 'LATEST_PER_SYMBOL_PER_1000MS',
}
const futureLiquidation: NormalizedLiquidation = {
  ...liquidation, exchangeTimestamp: evaluationAt + 1, knownAt: evaluationAt + 1,
  ingestedAt: evaluationAt + 1, notional: 1_000_000,
}
const futureCandle: MarketCandle = {
  ...candles.at(-1)!, t: evaluationAt + 1, closeTime: evaluationAt + interval,
  o: 999, h: 999, l: 999, c: 999,
}
const event: ResearchV2EventUniverse = {
  eventId: 'EVT-V2', eventOnsetAt: windowStart, eventDetectedAt: windowStart,
  sample: 'DEVELOPMENT', universeKnownAt: windowStart - 1, evaluationAt,
  universeSource: 'HISTORICAL_POINT_IN_TIME', symbols: ['TESTUSDT'],
}
const series: ResearchV2SymbolSeries = {
  symbol: 'TESTUSDT', candles: [...candles, futureCandle],
  openInterest: [oi(windowStart, 100), oi(evaluationAt, 102), oi(evaluationAt + 1, 500)],
  fundingHistory: [funding(evaluationAt - 8 * 3_600_000, 0.0001), funding(evaluationAt, 0.0002), funding(evaluationAt + 1, 0.01)],
  currentFunding: null, liquidations: [liquidation, futureLiquidation],
  liquidationCoverageFrom: null,
  liquidationCoverageIntervals: [{ startedAt: windowStart - 1, endedAt: null }],
}

const { feature, state } = buildResearchV2Feature(event, series)
assert.equal(feature.namespace, 'RESEARCH_V2')
assert.equal(feature.outcomeEvaluationPerformed, false)
assert.equal(feature.knownAtInvariant, true)
assert.equal(feature.oiDeltaPct, 2)
assert.equal(feature.oiKnownAt, evaluationAt)
assert.equal(feature.fundingRate, 0.0002)
assert.equal(feature.fundingKnownAt, evaluationAt)
assert.equal(feature.priceOiState, 'PRICE_UP_OI_UP')
assert.equal(feature.priceChangePct, 2)
assert.equal(feature.priceFundingState, 'PRICE_UP_FUNDING_CONTROLLED_OR_NEGATIVE')
assert.equal(feature.m6State, 'RISK_REBUILD')
assert.equal(feature.m6FullyComplete, true)
assert.equal(state.liquidations.coverage, 'FULL')
assert.equal(state.liquidations.latestKnownAt, evaluationAt - interval)

const completeReport = buildResearchV2CoverageReport({
  events: [event], series: new Map([['TESTUSDT', series]]), generatedAt: evaluationAt,
})
assert.equal(completeReport.report.reportType, 'COVERAGE_ONLY')
assert.equal(completeReport.report.inferenceUnit, 'EVENT')
assert.equal(completeReport.report.events.withUsableOi, 1)
assert.equal(completeReport.report.events.withFullyCompleteM6, 1)
assert.equal(completeReport.report.observations.fullyCompleteM6, 1)
assert.equal(completeReport.report.ranges.oi.to, evaluationAt + 1)
assert.equal(completeReport.report.ranges.liquidationCoverageFrom, windowStart - 1)

const partialSeries: ResearchV2SymbolSeries = {
  ...series,
  liquidationCoverageIntervals: [{ startedAt: evaluationAt - 2 * 3_600_000, endedAt: evaluationAt - interval }],
}
const partial = buildResearchV2Feature(event, partialSeries)
assert.equal(partial.feature.liquidationCoverage, 'PARTIAL')
assert.equal(partial.state.liquidations.shortNotional, null)
assert.equal(partial.feature.m6FullyComplete, false)

const absent = buildResearchV2CoverageReport({
  events: [{ ...event, symbols: ['MISSINGUSDT'] }], series: new Map(), generatedAt: evaluationAt,
})
assert.equal(absent.report.events.withUsableOi, 0)
assert.equal(absent.report.observations.usableFunding, 0)
assert.equal(absent.features[0].m6State, 'INCOMPLETE')

assert.throws(() => buildResearchV2CoverageReport({
  events: [event, { ...event, eventId: 'EVT-OOS', sample: 'OOS' }],
  series: new Map([['TESTUSDT', series]]),
}), /cannot mix DEVELOPMENT and OOS/)

const sixHours = 6 * 3_600_000
const historyStart = 1_780_000_000_000
const historicalCandles = (quoteVolume: number, count = 10): MarketCandle[] => Array.from({ length: count }, (_, index) => {
  const t = historyStart + index * sixHours
  return { t, closeTime: t + sixHours - 1, o: 100, h: 101, l: 99, c: 100,
    v: 10, quoteVolume, takerBuyBase: 5 }
})
const instruments: BinanceSymbol[] = [
  { symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
  { symbol: 'AAAUSDT', baseAsset: 'AAA', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
  { symbol: 'BBBUSDT', baseAsset: 'BBB', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
  { symbol: 'LATEUSDT', baseAsset: 'LATE', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
]
const onset = historyStart + 8 * sixHours
const pointInTime = buildResearchV2PointInTimeUniverses({
  events: [{ eventId: 'EVT-HIST', eventOnsetAt: onset, eventDetectedAt: onset + sixHours }],
  sample: 'DEVELOPMENT', evaluationHours: 4, instruments,
  candles: new Map([
    ['BTCUSDT', historicalCandles(100_000)],
    ['AAAUSDT', historicalCandles(2_000)],
    ['BBBUSDT', historicalCandles(1_000).map((row) => row.t < onset ? row : { ...row, quoteVolume: 9_000_000 })],
    ['LATEUSDT', historicalCandles(5_000, 1).map((row) => ({ ...row, t: onset, closeTime: onset + sixHours - 1 }))],
  ]),
  universe: { universeSize: 1, liquidityLookbackDays: 1, preCrashLookbackHours: 12, emaWarmupBars: 2, intervalMs: sixHours },
})
assert.deepEqual(pointInTime[0].symbols, ['AAAUSDT'])
assert.equal(pointInTime[0].universeKnownAt, onset - 1)
assert.equal(pointInTime[0].evaluationAt, onset + sixHours + 4 * 3_600_000)

const [empty] = buildResearchV2PointInTimeUniverses({
  events: [{ eventId: 'EVT-SHORT', eventOnsetAt: onset, eventDetectedAt: onset + sixHours }],
  sample: 'DEVELOPMENT', evaluationHours: 4, instruments, candles: new Map([['AAAUSDT', historicalCandles(2_000)]]),
  universe: { universeSize: 100, liquidityLookbackDays: 7, preCrashLookbackHours: 72, emaWarmupBars: 200, intervalMs: sixHours },
})
assert.deepEqual(empty.symbols, [])
const emptyCoverage = buildResearchV2CoverageReport({ events: [empty], series: new Map() })
assert.equal(emptyCoverage.report.eventCoverage[0].eligibleSymbols, 0)
assert.equal(emptyCoverage.features.length, 0)
assert.throws(() => buildResearchV2Feature({ ...event, universeKnownAt: event.eventDetectedAt }, series), /Invalid universe/)
assert.equal(buildResearchV2CoverageReport({ events: [], series: new Map(), sample: 'OOS' }).report.sample, 'OOS')

console.log('✓ Research V2 point-in-time features, universe, separation, and coverage verified')
