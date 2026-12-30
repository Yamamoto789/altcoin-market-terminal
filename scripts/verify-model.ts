import type { BinanceSymbol, MarketCandle } from '../server/binance/types.ts'
import { findAnchors } from '../server/domain/anchors.ts'
import { analyzeRecoveryUniverse } from '../server/domain/analysis.ts'
import { buildEvent, buildMarketMap, buildOverview, filterRotation } from '../server/domain/aggregates.ts'
import { currentEmaState, ema, findEmaInteractions } from '../server/domain/ema.ts'
import { detectEventEpisodes, marketStressDiagnostics, recordCooldownStress, type MarketStressDiagnostic } from '../server/domain/eventDetector.ts'
import { linearSlopePerHour, normalizedGiveBack, pathEfficiency, recoveryMilestones, recoveryRatio, recoveryRetention, recoveryState } from '../server/domain/recovery.ts'
import { mad, median, rankDescending, robustZ, spearmanRankCorrelation } from '../server/domain/statistics.ts'
import { validateCandles } from '../server/domain/validation.ts'
import { modelConfig } from '../server/config/model.ts'
import { forwardOutcome, sliceSeriesPointInTime, summarizeEma, type FactorObservation, type FactorSummary } from '../server/research/factorValidation.ts'
import { emaHoldQuality } from '../server/domain/ema.ts'
import { buildHistoricalUniverse, universeKnownAt } from '../server/research/historicalUniverse.ts'
import { aggregateFactorEvents } from '../server/research/multiEventValidation.ts'
import { assertOosSeparation, frozenSpecHash } from '../server/research/frozenSpec.ts'
import { exactTwoSidedSignTest } from '../server/research/oosValidation.ts'

const failures: string[] = []
const ok = (condition: boolean, message: string) => { if (!condition) failures.push(message) }
const closeTo = (actual: number, expected: number, message: string, tolerance = 1e-9) => ok(Math.abs(actual - expected) <= tolerance, `${message}: got ${actual}, want ${expected}`)
const BAR = 900_000
const T0 = 1_700_000_000_000 - (1_700_000_000_000 % BAR)

function candle(index: number, close: number, low = close * 0.99, high = close * 1.01): MarketCandle {
  return { t: T0 + index * BAR, closeTime: T0 + (index + 1) * BAR - 1, o: close, h: high, l: low, c: close, v: 100, quoteVolume: 10_000, takerBuyBase: 55 }
}

// Anchors: wick and structural closes are deliberately different.
const anchorCandles = [
  candle(0, 100, 99, 105), candle(1, 104, 103, 110), candle(2, 95, 94, 96),
  candle(3, 80, 60, 83), candle(4, 82), candle(5, 83),
  candle(6, 75, 70, 78), candle(7, 77), candle(8, 79), candle(9, 81),
]
const anchors = findAnchors(anchorCandles, anchorCandles[2].t, 0.5, 2)
ok(anchors.ok, 'anchors should resolve')
if (anchors.ok) {
  closeTo(anchors.value.wickLow, 60, 'wick low')
  closeTo(anchors.value.structuralLow, 75, 'later confirmed lowest close')
  ok(anchors.value.wickLow !== anchors.value.structuralLow, 'wick low must not become structural low')
  ok(anchors.value.crashLowAt === anchorCandles[6].t, 'two-bar confirmation should select later low')
}
const unconfirmed = findAnchors([...anchorCandles.slice(0, 8), candle(8, 70)], anchorCandles[2].t, 0.5, 2)
ok(unconfirmed.ok && unconfirmed.value.structuralLow === 80, 'unconfirmed final lower close must not replace structural low')

// Recovery formula, milestones, give-back, efficiency and state.
const recoveryCloses = [80, 86, 90, 96, 100, 94]
const recoveryTimes = recoveryCloses.map((_, index) => T0 + index * BAR)
closeTo(recoveryRatio(94, 80, 100), 70, 'recovery ratio')
const milestone = recoveryMilestones(recoveryTimes, recoveryCloses, 0, 80, 100)
closeTo(milestone[25].hours!, 0.25, 'T25')
closeTo(milestone[50].hours!, 0.5, 'T50')
closeTo(milestone[80].hours!, 0.75, 'T80')
closeTo(milestone[100].hours!, 1, 'T100')
ok(recoveryMilestones(recoveryTimes, [80, 82, 83], 0, 80, 100)[25].hours === null, 'unreached milestone is null')
closeTo(Math.max(...recoveryCloses.map((value) => recoveryRatio(value, 80, 100))), 100, 'max recovery')
closeTo(pathEfficiency([80, 90, 85, 95], 0), 15 / 25, 'path efficiency')
ok(recoveryState(101, 100, 105) === 'NEW_HIGH', 'NEW_HIGH state uses raw close')

// EMA calculations and all state branches.
const e20 = ema([...Array(20).fill(1), 2], 20)
ok(e20.slice(0, 19).every((value) => value === null), 'EMA20 warm-up is null')
closeTo(e20[19]!, 1, 'EMA20 SMA seed')
closeTo(e20[20]!, 1 + 2 / 21, 'EMA20 recurrence')
const e200 = ema(Array(200).fill(7), 200)
ok(e200.slice(0, 199).every((value) => value === null) && e200[199] === 7, 'EMA200 warm-up and seed')
const states = [
  ['BOUNCE', { close: 95, fomoHigh: 120, ema20: 90, ema200: 100, latestRejected: false }],
  ['TESTING_EMA200', { close: 99.5, fomoHigh: 120, ema20: 101, ema200: 100, latestRejected: false }],
  ['RECLAIM', { close: 101, fomoHigh: 120, ema20: 99, ema200: 100, latestRejected: false }],
  ['HOLDING_EMA200', { close: 105, fomoHigh: 120, ema20: 110, ema200: 100, latestRejected: false }],
  ['EMA200_REJECTED', { close: 95, fomoHigh: 120, ema20: 97, ema200: 100, latestRejected: true }],
  ['TREND_RECOVERED', { close: 110, fomoHigh: 120, ema20: 105, ema200: 100, latestRejected: false }],
  ['LEADER', { close: 121, fomoHigh: 120, ema20: 110, ema200: 100, latestRejected: false }],
] as const
for (const [expected, input] of states) ok(currentEmaState(input) === expected, `${expected} state`)
const interactions = findEmaInteractions([0, 1, 2, 3, 4].map((i) => T0 + i * BAR), [99, 101, 99, 98, 97], Array(5).fill(100), 0, 1, 3)
ok(interactions.ema200ReclaimedAt === T0 + BAR, 'EMA reclaim time')
ok(interactions.ema200RejectedAt === T0 + 2 * BAR && interactions.latestRejected, 'three-bar EMA rejection')
const alwaysAbove = findEmaInteractions([0, 1, 2].map((i) => T0 + i * BAR), [105, 104, 103], Array(3).fill(100), 0)
ok(alwaysAbove.ema200TestedAt === null && alwaysAbove.ema200ReclaimedAt === null, 'always above EMA200 is not a test or reclaim')
const approach = findEmaInteractions([T0, T0 + BAR], [98, 99.5], [100, 100], 0)
ok(approach.ema200TestedAt === T0 + BAR && approach.ema200ReclaimedAt === null, 'below-to-tolerance approach is a test only')
const genuineCross = findEmaInteractions([T0, T0 + BAR], [99, 101], [100, 100], 0)
ok(genuineCross.ema200TestedAt === T0 + BAR && genuineCross.ema200ReclaimedAt === T0 + BAR, 'below-to-above transition is a genuine reclaim')

// Robust statistics and deterministic ranking.
closeTo(median([4, 1, 3, 2]), 2.5, 'median')
closeTo(mad([1, 2, 2, 3, 1000]), 1, 'MAD')
closeTo(robustZ(10, [10, 10, 10]), 0, 'zero MAD fallback')
ok(Math.abs(robustZ(11, [9, 10, 10, 11, 100_000])) < 1, 'extreme outlier must not dominate robust z')
const tied = rankDescending([{ s: 'B', v: 5 }, { s: 'A', v: 5 }, { s: 'C', v: 1 }], (item) => item.v, (item) => item.s)
ok(tied.map((item) => item.item.s).join('') === 'ABC', 'ties sort deterministically by symbol')
ok(tied.map((item) => item.order).join() === '1,2,3' && tied.map((item) => item.rank).join() === '1,1,3', 'tied values share a rank, not a display position')
ok(tied.map((item) => item.percentile).join() === '75,75,0', 'tied values share the mid-rank percentile')
closeTo(spearmanRankCorrelation([1, 2, 3, 4], [8, 6, 4, 2])!, -1, 'Spearman rank correlation')

// Breadth-aware event detection: breadth may open an event even when the median does not.
const breadthSeries = new Map<string, MarketCandle[]>()
for (let index = 0; index < 10; index += 1) {
  breadthSeries.set(`S${index}`, [candle(0, 100, 100, 100), candle(1, index < 4 ? 80 : 95, index < 4 ? 80 : 95, index < 4 ? 80 : 95)])
}
const eventStress = { medianDrawdownPct: -15, breadthDown10Pct: 35, breadthDown15Pct: 20, breadthDown20Pct: 20, minimumConditions: 2 }
const breadthDiagnostic = marketStressDiagnostics(breadthSeries, 2, eventStress, 80).at(-1)!
ok(breadthDiagnostic.medianDrawdownPct > -15 && breadthDiagnostic.stressActive, 'breadth can trigger stress without median threshold')
ok(breadthDiagnostic.breadthDown20Pct === 40 && breadthDiagnostic.conditionsMet === 3, 'breadth diagnostics are exact')
ok(breadthDiagnostic.barOpenAt === T0 + BAR && breadthDiagnostic.knownAt === T0 + 2 * BAR - 1, 'closed-bar stress is known only at candle close time')
const sparseSeries = new Map([...breadthSeries].map(([symbol, candles], index) => [symbol, index < 7 ? candles : candles.slice(0, 1)]))
const sparseDiagnostic = marketStressDiagnostics(sparseSeries, 2, eventStress, 80).at(-1)!
ok(sparseDiagnostic.coveragePct === 70 && !sparseDiagnostic.sufficientCoverage && !sparseDiagnostic.stressActive, 'minimum coverage blocks thin event signals')

const diagnostic = (index: number, stressActive: boolean, medianDrawdownPct: number, sufficientCoverage = true): MarketStressDiagnostic => ({
  timestamp: T0 + index * BAR, barOpenAt: T0 + index * BAR, barCloseAt: T0 + (index + 1) * BAR - 1,
  knownAt: T0 + (index + 1) * BAR - 1, medianDrawdownPct, drawdownP25Pct: medianDrawdownPct,
  drawdownP10Pct: medianDrawdownPct - 2, breadthDown10Pct: stressActive ? 60 : 0,
  breadthDown15Pct: stressActive ? 40 : 0, breadthDown20Pct: stressActive ? 20 : 0,
  breadthDown30Pct: 0, crossSectionDispersion: 1, eligibleSymbols: sufficientCoverage ? 10 : 1,
  totalSymbols: 10, coveragePct: sufficientCoverage ? 100 : 10, sufficientCoverage,
  conditionsMet: stressActive ? 3 : 0, stressActive,
})
const episodes = detectEventEpisodes([
  diagnostic(0, true, -16), diagnostic(1, false, -99, false), diagnostic(2, true, -22),
  diagnostic(3, false, -10), diagnostic(4, false, -8),
], 2)
ok(episodes.length === 1 && episodes[0].startedAt === T0, 'event onset is the first stress bar')
ok(episodes[0].stressPeakAt === T0 + BAR - 1, 'canonical breadth peak uses known-at time')
ok(episodes[0].medianStressPeak.at === T0 + 3 * BAR - 1, 'independent median peak ignores insufficient-coverage lower print')
ok(episodes[0].endedAt === T0 + 4 * BAR - 1, 'event ends at the known-at time of the first confirmed inactive-run bar')

const onsetFixture = [diagnostic(0, false, -8), diagnostic(1, true, -16), diagnostic(2, false, -5), diagnostic(3, false, -4)]
onsetFixture[0].breadthDown10Pct = 12
const onsetEpisode = detectEventEpisodes(onsetFixture, 2, { maxLookbackBars: 4, minBreadth10Pct: 10, minBreadthAccelerationPct: 2, maxInactiveGapBars: 0 })[0]
ok(onsetEpisode.eventOnsetAt === T0 && onsetEpisode.eventDetectedAt === T0 + 2 * BAR - 1, 'retrospective onset may precede closed-bar detection')
ok(onsetEpisode.eventDetectedAt > onsetEpisode.eventOnsetAt, 'trading evaluation cannot begin at retrospective onset')

for (const gap of [[], [diagnostic(2, false, -5, false)]]) {
  const interrupted = detectEventEpisodes([diagnostic(0, true, -20), diagnostic(1, false, -5), ...gap, diagnostic(3, false, -4)], 2)
  ok(interrupted[0].recoveredAt === null, 'missing coverage must break the consecutive exit run')
}
const peakFixture = [diagnostic(0, true, -20), diagnostic(1, true, -15), diagnostic(2, false, -8), diagnostic(3, false, -7)]
peakFixture[0].breadthDown20Pct = 10; peakFixture[1].breadthDown20Pct = 30
const splitPeak = detectEventEpisodes(peakFixture, 2)[0]
ok(splitPeak.medianStressPeak.at === T0 + BAR - 1, 'median component peak is preserved')
ok(splitPeak.breadthStressPeak.at === T0 + 2 * BAR - 1, 'breadth component peak is independent when breadth worsens')

// Stress during cooldown is described separately and never changes detection.
// S = stress, . = calm, ? = below the coverage floor, _ = bar absent from history.
const known = (index: number) => T0 + (index + 1) * BAR - 1
const history = (pattern: string, depths: Record<number, number> = {}) => [...pattern].flatMap((mark, index) =>
  mark === '_' ? [] : [diagnostic(index, mark === 'S', depths[index] ?? (mark === 'S' ? -16 : mark === '?' ? -99 : -5), mark !== '?')])
const cooldownCase = (pattern: string, cooldownBars: number, depths?: Record<number, number>) => {
  const bars = history(pattern, depths)
  const detected = detectEventEpisodes(bars, 2, undefined, cooldownBars)
  const before = JSON.stringify([bars, detected])
  const records = recordCooldownStress(bars, detected, 2, cooldownBars)
  ok(JSON.stringify([bars, detected]) === before, `${pattern}: recording must not change diagnostics or episodes`)
  return { detected, records }
}

const twoCrashes = cooldownCase('S...SS......', 6, { 5: -30 })
ok(twoCrashes.detected.length === 1 && twoCrashes.detected[0].medianStressPeak.value === -16, 'a crash in cooldown adds no event and leaves the recorded peak alone')
const [secondWave] = twoCrashes.records[0].waves
ok(twoCrashes.records[0].status === 'COMPLETE' && twoCrashes.records[0].waves.length === 1, 'the second crash is recorded once')
ok(twoCrashes.records[0].startedAt === known(2) && twoCrashes.records[0].endedAt === known(8), 'cooldown runs from exit confirmation through its last covered bar')
ok(secondWave.startedAt === known(4) && secondWave.lastStressAt === known(5) && secondWave.clearedAt === known(6), 'wave times use known-at closes')
ok(secondWave.stressBars === 2 && secondWave.durationHours === 0.5 && secondWave.endedBy === 'CLEARED', 'wave persistence is explicit')
ok(secondWave.medianStressPeak.at === known(5) && secondWave.medianStressPeak.value === -30, 'wave severity keeps its own peak')
ok(secondWave.tailStressPeak.value === -32 && secondWave.breadthStressPeak.value === 20 && secondWave.deeperThanEvent, 'tail, breadth and comparison with the event are recorded')
ok(!cooldownCase('S...S.......', 6, { 4: -12 }).records[0].waves[0].deeperThanEvent, 'a shallower wave is not described as deeper')

// Exit confirms at bar 2, so a three-bar cooldown covers bars 3 to 5.
const boundary = (pattern: string) => {
  const { detected, records } = cooldownCase(pattern, 3)
  return `${detected.length}:${records.map((row) => row.waves.map((wave) => `${wave.stressBars}${wave.endedBy}`).join('+') || '-').join('|')}`
}
ok(boundary('S.S......') === '1:-', 'stress before the exit confirms extends the same event')
ok(boundary('S..S.....') === '1:1CLEARED', 'the first cooldown bar is recorded')
ok(boundary('S....S...') === '1:1COOLDOWN_END', 'the last cooldown bar is recorded')
ok(boundary('S.....S..') === '2:-|-', 'the first bar after cooldown opens an event and is not a wave')
const spanning = cooldownCase('S....SS..', 3)
ok(boundary('S....SS..') === '2:1COOLDOWN_END|-' && spanning.detected[1].eventDetectedAt === known(6), 'a wave crossing the boundary keeps only its cooldown bars')
ok(cooldownCase('S...S.S......', 8).records[0].waves.length === 1, 'a pause shorter than the exit rule stays one wave')
ok(cooldownCase('S..S..S......', 8).records[0].waves.length === 2, 'a confirmed pause separates two waves')
ok(cooldownCase('S..SS', 0).records[0].waves.length === 0, 'no cooldown, no cooldown stress')

// Unknown bars neither consume the cooldown nor count as calm.
for (const [mark, meaning] of [['?', 'low coverage'], ['_', 'absent']] as const) {
  const delayed = cooldownCase(`S..${mark}${mark}S...`, 1)
  ok(delayed.detected.length === 1 && delayed.records[0].waves.length === 1 && delayed.records[0].unobservedBars === 2, `${meaning} bars do not consume the cooldown`)
  const [split] = cooldownCase(`S..S.${mark}.S....`, 9).records[0].waves
  ok(split.stressBars === 2 && split.unobservedBars === 1 && split.durationHours === 1.25, `${meaning} bars cannot confirm that a wave cleared`)
}
const blind = cooldownCase('S..???', 4).records[0]
ok(blind.status === 'INCOMPLETE' && blind.endedAt === null && blind.observedBars === 0 && blind.unobservedBars === 3 && !blind.waves.length, 'an unobserved cooldown is incomplete, not calm')
const cutOff = cooldownCase('S...S', 8).records[0]
ok(cutOff.status === 'INCOMPLETE' && cutOff.waves[0].endedBy === 'HISTORY_END' && cutOff.waves[0].clearedAt === null, 'history ending inside a wave leaves its end unknown')
ok(cooldownCase('SS.', 4).records[0].status === 'NOT_STARTED', 'an event without a confirmed exit has no cooldown')
let rejected = false
try { recordCooldownStress(history('.'), twoCrashes.detected, 2, 6) } catch { rejected = true }
ok(rejected, 'episodes from other diagnostics are rejected')

// Every stress bar belongs to exactly one event or one cooldown wave.
let seed = 52
const random = () => (seed = seed * 48_271 % 2_147_483_647) / 2_147_483_647
for (let round = 0; round < 400; round += 1) {
  const pattern = Array.from({ length: 80 }, () => { const n = random(); return n < 0.3 ? 'S' : n < 0.9 ? '.' : n < 0.95 ? '?' : '_' }).join('')
  const { detected, records } = cooldownCase(pattern, Math.floor(random() * 12))
  const stressed = history(pattern).filter((bar) => bar.stressActive).map((bar) => bar.knownAt)
  const inside = (at: number) => detected.filter((event) => at >= event.eventDetectedAt && at < (event.recoveredAt ?? Infinity)).length
    + records.flatMap((record) => record.waves).filter((wave) => at >= wave.startedAt && at <= wave.lastStressAt).length
  ok(stressed.every((at) => inside(at) === 1), `${pattern}: every stress bar is accounted for once`)
  ok(records.every((record) => record.waves.every((wave) => wave.startedAt > record.startedAt! && (record.endedAt === null || wave.lastStressAt <= record.endedAt))), `${pattern}: waves stay inside their cooldown`)
}

// Validation rejects gaps and NaN without interpolation.
ok(validateCandles([candle(0, 10), candle(2, 10)], BAR) === 'kline gap', 'candle gap rejection')
const nanCandle = candle(0, 10); nanCandle.c = Number.NaN
ok(validateCandles([nanCandle], BAR) === 'invalid candle data', 'NaN rejection')
ok(validateCandles([{ ...candle(0, 10), closeTime: T0 }], BAR) === 'invalid candle data', 'incorrect close timestamp')
ok(validateCandles([{ ...candle(0, 10), takerBuyBase: -1 }], BAR) === 'invalid candle data', 'negative taker quantity')

// Research factor helpers preserve explicit null and units.
closeTo(recoveryRetention(90, 100)!, 0.9, '90/100 recovery retention')
closeTo(recoveryRetention(20, 30)!, 2 / 3, '20/30 recovery retention')
ok(recoveryRetention(10, 0) === null && normalizedGiveBack(10, -1) === null, 'pathological retention is null')
closeTo(linearSlopePerHour([T0, T0 + BAR, T0 + 2 * BAR], [0, 2, 4])!, 8, 'linear recovery slope in percentage points per hour')
const hold = emaHoldQuality([0, 1, 2, 3].map((i) => T0 + i * BAR), [99, 101, 102, 99], [100, 100, 100, 100], T0 + BAR)
ok(hold.barsAboveEma200SinceReclaim === 2 && hold.ema200HoldRatio === 2 / 3, 'EMA200 hold ratio counts exact closed bars since reclaim')

// Historical liquidity, not current ticker volume, selects the event universe.
const histA: BinanceSymbol = { symbol: 'HIGHPRESENTUSDT', baseAsset: 'HIGHPRESENT', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' }
const histB: BinanceSymbol = { symbol: 'HISTORICALUSDT', baseAsset: 'HISTORICAL', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' }
const future: BinanceSymbol = { symbol: 'FUTUREUSDT', baseAsset: 'FUTURE', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' }
const liquidityCandles = (quoteVolume: number, offset = 0) => Array.from({ length: 100 }, (_, index) => ({ ...candle(index + offset, 100), quoteVolume }))
const historicalUniverse = buildHistoricalUniverse({
  eventId: 'TEST', knownAt: candle(99, 100).closeTime, instruments: [histA, histB, future],
  candles: new Map([[histA.symbol, liquidityCandles(10)], [histB.symbol, liquidityCandles(100)], [future.symbol, liquidityCandles(1000, 100)]]),
  config: { universeSize: 1, liquidityLookbackDays: 1, preCrashLookbackHours: 1, emaWarmupBars: 2, intervalMs: BAR },
})
ok(historicalUniverse.selected[0]?.symbol === histB.symbol, 'historical liquidity determines top-N universe')
ok(historicalUniverse.rows.find((row) => row.symbol === future.symbol)?.exclusionReason === 'LISTED_AFTER_EVENT', 'post-event listing is excluded')

const hitRows = [
  { eventId: 'E', evaluationHours: 2, forwardHours: 6, emaResearchCategory: 'NO_TEST', forwardReturnPct: 1, forwardVsBtcPct: -1, forwardVsEthPct: 1, forwardVsSectorPct: 1, forwardMAEPct: -2, forwardMaxDrawdownPct: -3, laterBrokeFomoHigh: false },
  { eventId: 'E', evaluationHours: 2, forwardHours: 6, emaResearchCategory: 'NO_TEST', forwardReturnPct: 2, forwardVsBtcPct: 1, forwardVsEthPct: -1, forwardVsSectorPct: 1, forwardMAEPct: -1, forwardMaxDrawdownPct: -2, laterBrokeFomoHigh: false },
] as unknown as FactorObservation[]
const hitSummary = summarizeEma(hitRows)[0]
ok(hitSummary.hitRateVsUniversePct === 50 && hitSummary.hitRateVsBtcPct === 50 && hitSummary.hitRateVsSectorPct === 100, 'EMA hit rates use independent explicit benchmarks')

const benchmarkRows = hitRows.map((row, index) => ({
  ...row, eventEligibleMedianForwardReturn: 1.5, pointInTimeUniverseMedianForwardReturn: 10,
  pointInTimeUniverseForwardSample: 4, eventEligibleForwardSample: 2, forwardReturnPct: index + 1,
}))
const benchmarkSummary = summarizeEma(benchmarkRows)[0]
ok(benchmarkSummary.hitRateVsEventEligiblePct === 50, 'event-eligible benchmark uses the recovery sample median')
ok(benchmarkSummary.hitRateVsPointInTimeUniversePct === 0, 'point-in-time benchmark uses the complete selected universe median')

const factorEvent = (eventId: string, sample: number, ic: number): FactorSummary => ({
  eventId, evaluationHours: 2, forwardHours: 6, factor: 'Recovery', factorKey: 'recoveryPct', direction: 'HIGHER_IS_STRONGER', target: 'forwardVsBtcPct',
  totalUniverse: sample, eventEligible: sample, structuralLowConfirmed: sample, eligibleSample: sample, factorAvailable: sample,
  outcomeAvailable: sample, finalAnalysisSample: sample, spearman: ic, orientedSpearman: ic, topQuintileCount: 4,
  bottomQuintileCount: 4, topMedian: 1, bottomMedian: 0, medianSpread: 1, topHitRateVsUniversePct: 50,
  topHitRateVsEventEligiblePct: 50, topHitRateVsPointInTimeUniversePct: 50,
  topHitRateVsBtcPct: 50, topHitRateVsEthPct: 50, topHitRateVsSectorPct: 50,
})
const equalWeight = aggregateFactorEvents([factorEvent('BIG', 200, 0.5), factorEvent('SMALL', 20, -0.5)])[0]
ok(equalWeight.meanEventIC === 0 && equalWeight.eventCount === 2, 'event-equal aggregation prevents a 200-symbol event dominating a 20-symbol event')

const excursion = forwardOutcome([candle(0, 100, 99, 101), candle(1, 98, 90, 105)], candle(0, 100).closeTime, 0.25, BAR)!
closeTo(excursion.forwardCloseMAEPct, -2, 'close-path MAE')
closeTo(excursion.forwardIntrabarMAEPct, -10, 'intrabar MAE uses future low')
closeTo(excursion.forwardIntrabarMFEPct, 5, 'intrabar MFE uses future high')

const timingA = liquidityCandles(10)
const timingB = liquidityCandles(20)
timingA[99].quoteVolume = 10_000
const timingEvent = { eventOnsetAt: candle(99, 100).t, eventDetectedAt: candle(100, 100).closeTime }
const timingConfig = { universeSize: 1, liquidityLookbackDays: 1, preCrashLookbackHours: 1, emaWarmupBars: 2, intervalMs: BAR }
const timingInstruments = [histA, histB]
const timingCandles = new Map([[histA.symbol, timingA], [histB.symbol, timingB]])
const preOnsetUniverse = buildHistoricalUniverse({ eventId: 'TIMING', knownAt: universeKnownAt('PRE_ONSET', timingEvent), instruments: timingInstruments, candles: timingCandles, config: timingConfig })
const preDetectionUniverse = buildHistoricalUniverse({ eventId: 'TIMING', knownAt: universeKnownAt('PRE_DETECTION', timingEvent), instruments: timingInstruments, candles: timingCandles, config: timingConfig })
ok(preOnsetUniverse.selected[0]?.symbol === histB.symbol && preDetectionUniverse.selected[0]?.symbol === histA.symbol, 'PRE_ONSET and PRE_DETECTION universes are independently reproducible')

const frozenBase = { specId: 'test', threshold: 1, specHash: '' }
ok(frozenSpecHash(frozenBase) !== frozenSpecHash({ ...frozenBase, threshold: 2 }), 'changing a frozen parameter changes specHash')
let overlapRejected = false
try { assertOosSeparation({ from: 100, to: 200 }, { from: 150, to: 250 }) } catch { overlapRejected = true }
ok(overlapRejected, 'overlapping OOS periods are rejected without an explicit override')
closeTo(exactTwoSidedSignTest(3, 1)!, 0.625, 'exact sign test uses event counts')

// Point-in-time replay must not see a lower low that appears after evaluation.
const replayCandles = [
  candle(0, 100), candle(1, 100, 99, 110), candle(2, 90), candle(3, 80), candle(4, 82),
  candle(5, 83), candle(6, 75), candle(7, 76), candle(8, 77),
]
const replayAt = replayCandles[5].closeTime
const historicalAnchors = findAnchors(sliceSeriesPointInTime(replayCandles, replayAt), replayCandles[2].t, 0.5, 2)
const hindsightAnchors = findAnchors(replayCandles, replayCandles[2].t, 0.5, 2)
ok(historicalAnchors.ok && historicalAnchors.value.structuralLow === 80, 'historical replay keeps the then-confirmed structural low')
ok(hindsightAnchors.ok && hindsightAnchors.value.structuralLow === 75, 'later lower low is visible only with hindsight')

function fixtureSeries(kind: 'alt' | 'benchmark'): MarketCandle[] {
  return Array.from({ length: 500 }, (_, index) => {
    let close = kind === 'benchmark' ? 100 + index * 0.01 : 110 + Math.sin(index / 20)
    if (kind === 'alt' && index === 300) close = 88
    if (kind === 'alt' && index === 302) close = 80
    if (kind === 'alt' && index === 303) close = 82
    if (kind === 'alt' && index === 304) close = 84
    if (kind === 'alt' && index > 304) close = 84 + (index - 304) * 0.08
    let high = close * 1.002
    let low = close * 0.998
    if (kind === 'alt' && index === 299) high = 120
    if (kind === 'alt' && index === 300) { high = 100; low = 75 }
    if (kind === 'alt' && index === 302) { high = 90; low = 78 }
    return candle(index, close, low, high)
  })
}
const good: BinanceSymbol = { symbol: 'GOODUSDT', baseAsset: 'GOOD', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' }
const bad: BinanceSymbol = { symbol: 'BADUSDT', baseAsset: 'BAD', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' }
const eventStartAt = T0 + 300 * BAR
const config = { ...modelConfig, eventStartAt, preCrashLookbackHours: 72, minSymbolDrawdownPct: 15 }
const analyzed = analyzeRecoveryUniverse({
  ranking: [good, bad],
  candles: new Map([['GOODUSDT', fixtureSeries('alt')], ['BTCUSDT', fixtureSeries('benchmark')], ['ETHUSDT', fixtureSeries('benchmark')]]),
  tickers: new Map(), failures: new Map([['BADUSDT', 'request failed']]),
}, config)
ok(analyzed.assets.length === 1, 'valid symbol should compute')
ok(analyzed.coverage.requested === 2 && analyzed.coverage.computed === 1, 'partial failure must retain snapshot')
ok(analyzed.coverage.excluded.some((group) => group.symbols.includes('BADUSDT')), 'partial failure appears in coverage')

// Aggregates share exact asset values and filtered summaries use filtered rows.
const rising = fixtureSeries('alt').map((bar, index) => {
  const price = index < 300 ? 100 : 130 + index - 300
  return { ...bar, o: price, h: price, l: price, c: price }
})
const rally = analyzeRecoveryUniverse({
  ranking: [good], candles: new Map([[good.symbol, rising]]), tickers: new Map(), failures: new Map(),
}, config)
ok(!rally.assets.length, 'a positive price change must never qualify as a crash')
const cohort = [good, bad, { ...good, symbol: 'THIRDUSDT', baseAsset: 'THIRD' }]
const relative = analyzeRecoveryUniverse({
  ranking: cohort, tickers: new Map(), failures: new Map(),
  candles: new Map(cohort.map((item, index) => {
    const bars = fixtureSeries('alt')
    const last = bars.at(-1)!
    last.c = last.h = 110 + index * 5
    return [item.symbol, bars]
  })),
}, config)
closeTo(relative.assets.find(asset => asset.symbol === good.symbol)!.relative.vsSectorPct!, -7.5 / 80 * 100, 'leave-one-out peer median')
const event = buildEvent(eventStartAt, analyzed.stressPeakAt, analyzed.assets, analyzed.details, config)
const map = buildMarketMap(analyzed.assets)
ok(map.points[0].recoveryPct === analyzed.assets[0].recovery.recoveryPct, 'Rotation and Market Map share recovery value')
const overview = buildOverview(event, analyzed.assets, analyzed.details)
ok(overview.recoveryDistribution.buckets.reduce((sum, bucket) => sum + bucket.count, 0) === analyzed.assets.length, 'recovery distribution total')
ok(overview.crashDistribution.buckets.reduce((sum, bucket) => sum + bucket.count, 0) === analyzed.assets.length, 'crash distribution total')
const page = filterRotation(analyzed.assets, { eventId: event.id, search: 'GOOD' })
closeTo(page.summary.medianRecoveryPct!, analyzed.assets[0].recovery.recoveryPct, 'filtered recovery summary')

console.log(failures.length ? `✗ ${failures.length} model failure(s):\n  ${failures.join('\n  ')}` : '✓ recovery model verified')
process.exit(failures.length ? 1 : 0)
