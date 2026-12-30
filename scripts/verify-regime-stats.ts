import assert from 'node:assert/strict'
import { mockAssets, mockEvent } from '../handoff/mock-repository.ts'
import type { RecoveryAsset } from '../handoff/types.ts'
import type { BinanceSymbol, MarketCandle } from '../server/binance/types.ts'
import { resolveModelConfig } from '../server/config/modelSettings.ts'
import { buildMarketMap, buildOverview } from '../server/domain/aggregates.ts'
import { analyzeRecoveryUniverse } from '../server/domain/analysis.ts'
import { rankDescending, spearmanRankCorrelation } from '../server/domain/statistics.ts'
import {
  quintileSplit, summarizeFactors, type EvaluationCoverage, type FactorObservation, type FactorSummary,
} from '../server/research/factorValidation.ts'
import { aggregateFactorEvents } from '../server/research/multiEventValidation.ts'
import { bucketLabel, medianPosition, symmetricExtent } from '../src/components/charts/scales.ts'

// Deterministic checks for the event map, histograms and factor statistics
// (#71, #73, #74). Synthetic data only. No network and no research files.

const close = (actual: number | null | undefined, expected: number, message: string) =>
  assert.ok(typeof actual === 'number' && Math.abs(actual - expected) < 1e-9, `${message}: ${actual} != ${expected}`)

/* ── tied ranks ─────────────────────────────────────────────────────── */

const percentiles = (values: number[]) => rankDescending(values.map((v, i) => ({ v, i })), (r) => r.v, (r) => String(r.i)).map((r) => r.percentile)
assert.deepEqual(percentiles([7]), [50], 'a lone symbol is neutral, not last')
assert.deepEqual(percentiles([4, 4, 4, 4]), [50, 50, 50, 50], 'a fully tied sample is neutral')
assert.deepEqual(percentiles([1, 2, 3]), [100, 50, 0])
assert.deepEqual(percentiles([9, 5, 5, 1]), [100, 50, 50, 0])
assert.deepEqual(percentiles([]), [])

/* ── event map, through the real recovery model ─────────────────────── */

const BAR = 900_000, BARS = 420, CRASH = 300
const T0 = 1_780_000_200_000 - (1_780_000_200_000 % BAR)
const config = { ...resolveModelConfig({}), eventStartAt: T0 + CRASH * BAR }

interface Member { name: string; level?: number; move?: number; scale?: number; bars?: number }

/** Flat at 100, crashes to 80, then holds `level`. The last hour changes by `move` percent and ends at `level`. */
function series({ level = 90, move = 0, scale = 1, bars = BARS }: Member): MarketCandle[] {
  return Array.from({ length: bars }, (_, index) => {
    const c = scale * (index < CRASH ? 100 : index === CRASH ? 80 : index < CRASH + 8 ? 82
      : index >= BARS - 4 ? level : level / (1 + move / 100))
    const t = T0 + index * BAR
    return { t, closeTime: t + BAR - 1, o: c, h: c, l: c, c, v: 100, quoteVolume: 10_000, takerBuyBase: 50, takerBuyQuote: 5_000 }
  })
}
function analyze(members: Member[]) {
  const ranking: BinanceSymbol[] = members.map(({ name }) => ({
    symbol: `${name}USDT`, baseAsset: name, quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING',
  }))
  const { assets } = analyzeRecoveryUniverse({
    ranking, candles: new Map(members.map((member) => [`${member.name}USDT`, series(member)])), tickers: new Map(), failures: new Map(),
  }, config)
  assert.equal(assets.length, members.length, 'every synthetic member must qualify')
  return assets
}
const mapOf = (members: Member[]) => {
  const map = buildMarketMap(analyze(members))
  return { ...map, at: (name: string) => map.points.find((point) => point.base === name)!, count: (key: string) => map.quadrants.find((q) => q.quadrant === key)!.count }
}

const lone = mapOf([{ name: 'ONE', move: 3 }])
assert.deepEqual([lone.at('ONE').x, lone.at('ONE').y, lone.at('ONE').quadrant], [50, 0, 'NEUTRAL'], 'a one-symbol event is neutral')

// The same recoveries with the hourly moves reversed. y must follow the move, not x.
const levels = [84, 88, 92, 96], names = ['AA', 'BB', 'CC', 'DD']
const rising = mapOf(names.map((name, i) => ({ name, level: levels[i], move: i })))
const falling = mapOf(names.map((name, i) => ({ name, level: levels[i], move: 3 - i })))
assert.deepEqual(names.map((name) => rising.at(name).x), names.map((name) => falling.at(name).x), 'recovery alone sets x')
for (const [i, name] of names.entries()) {
  close(rising.at(name).y, i - 1.5, `${name} rising y`)
  close(falling.at(name).y, 1.5 - i, `${name} falling y`)
}
const four = mapOf([
  { name: 'AA', level: 84, move: 1 }, { name: 'BB', level: 88, move: -1 }, { name: 'CC', level: 92, move: 2 }, { name: 'DD', level: 96, move: -2 },
])
assert.deepEqual(names.map((name) => four.at(name).quadrant),
  ['LOW_RECOVERY_1H_ABOVE', 'LOW_RECOVERY_1H_BELOW', 'HIGH_RECOVERY_1H_ABOVE', 'HIGH_RECOVERY_1H_BELOW'], 'all four sides are reachable')

// Ties. Different price scales produce different float noise and must still tie.
const tied = [{ level: 90, move: 1, scale: 1 }, { level: 90, move: 1, scale: 0.0037 }, { level: 90, move: 1, scale: 713.7 }]
for (const order of [['AA', 'BB', 'CC'], ['CC', 'AA', 'BB']]) {
  const map = mapOf(tied.map((member, i) => ({ ...member, name: order[i] })))
  for (const point of map.points) assert.deepEqual([point.x, point.y, point.quadrant], [50, 0, 'NEUTRAL'], 'ties are neutral under any name')
}
const base = [{ level: 96, move: 2 }, { level: 90, move: 1 }, { level: 90, move: -1 }, { level: 84, move: 0 }, { level: 82.5, move: -3 }]
const placed = (order: string[]) => {
  const assets = analyze(base.map((member, i) => ({ ...member, name: order[i] })))
  return order.map((name) => {
    const asset = assets.find((item) => item.base === name)!
    return [asset.recovery.recoveryPercentile, asset.recovery.recoveryRank, asset.relative.sectorRank, asset.relative.momentum1hVsEventPct]
  })
}
assert.deepEqual(placed(['AA', 'BB', 'CC', 'DD', 'EE']), placed(['EE', 'DD', 'CC', 'BB', 'AA']), 'renaming symbols moves nothing')

// A stale symbol is missing. It neither gets a zero nor shifts the median.
const stale = mapOf([{ name: 'AA', move: 1 }, { name: 'BB', move: 3 }, { name: 'LATE', move: 50, bars: BARS - 1 }])
assert.deepEqual([stale.at('LATE').y, stale.at('LATE').quadrant], [null, 'UNAVAILABLE'])
close(stale.at('AA').y, -1, 'the median uses aligned symbols only')
const missing = stale.quadrants.find((q) => q.quadrant === 'UNAVAILABLE')!
assert.deepEqual([missing.count, missing.medianMomentumPct], [1, null])
const empty = stale.quadrants.find((q) => q.count === 0)!
assert.deepEqual([empty.medianRecoveryPct, empty.medianMomentumPct], [null, null], 'an empty side has no median')
for (const map of [lone, rising, four, stale]) assert.equal(map.quadrants.reduce((sum, q) => sum + q.count, 0), map.points.length)

// Archived rows predate the field. Filtering never moves a point.
const archived: RecoveryAsset[] = JSON.parse(JSON.stringify(mockAssets))
for (const asset of archived) delete asset.relative.momentum1hVsEventPct
assert.ok(buildMarketMap(archived).points.every((point) => point.y === null && point.quadrant === 'UNAVAILABLE'))
const all = new Map(buildMarketMap(mockAssets).points.map((point) => [point.symbol, point]))
for (const point of buildMarketMap(mockAssets.filter((asset) => asset.sector === 'AI')).points) assert.deepEqual(point, all.get(point.symbol))

/* ── histograms, in process and after a JSON round trip ─────────────── */

const overviewOf = (recoveries: number[], depths = recoveries.map(() => 20)) => buildOverview(mockEvent, recoveries.map((recoveryPct, i) => ({
  ...mockAssets[0], symbol: `S${i}USDT`,
  recovery: { ...mockAssets[0].recovery, recoveryPct }, crash: { ...mockAssets[0].crash, drawdownPct: -depths[i] },
})), new Map(), [])
const customFloor = overviewOf([0, 10, 30], [12, 15, 24]).crashDistribution.buckets
assert.equal(customFloor.reduce((n, b) => n + b.count, 0), 3)
assert.equal(bucketLabel(customFloor[0]), '0-20%')
assert.equal(buildMarketMap([{...mockAssets[0], quoteVolume24h: null}]).points[0].size, null)
assert.equal(buildMarketMap([{...mockAssets[0], quoteVolume24h: 0}]).points[0].size, 0)
const edges = overviewOf([-5, 19.999, 20, 50, 80, 99.999, 100, 100.001], [15, 19.999, 20, 30, 49.999, 50, 50.001, 90])
const wire: typeof edges = JSON.parse(JSON.stringify(edges))
assert.deepEqual(wire.recoveryDistribution, edges.recoveryDistribution, 'JSON keeps the recovery histogram')
assert.deepEqual(wire.crashDistribution, edges.crashDistribution, 'JSON keeps the crash histogram')
const labels = (d: typeof edges.recoveryDistribution) => d.buckets.map((b) => [b.key, b.count])
assert.deepEqual(labels(edges.recoveryDistribution), [['<20%', 2], ['20-50%', 1], ['50-80%', 1], ['80-100%', 2], ['≥100%', 2]])
assert.deepEqual(labels(edges.crashDistribution), [['15-20%', 2], ['20-30%', 1], ['30-50%', 2], ['≥50%', 3]])
for (const { buckets } of [edges.recoveryDistribution, edges.crashDistribution]) {
  for (const bucket of buckets) assert.equal(bucketLabel(bucket), bucket.key)
}
assert.equal(bucketLabel({ lower: 100, upper: null }), '≥100%', 'archives keyed >100% are relabelled from their bounds')
assert.equal(bucketLabel({ lower: Number.NEGATIVE_INFINITY, upper: 20 }), '<20%')

const marker = (recovery: number) => {
  const { recoveryDistribution: d } = overviewOf([recovery])
  const sent: typeof d = JSON.parse(JSON.stringify(d))
  const position = medianPosition(d.buckets, d.median)
  assert.equal(position, medianPosition(sent.buckets, sent.median), 'both modes place the marker alike')
  return position
}
close(marker(10.4), 0.02, 'a 10.4% median is drawn inside the first bucket')
close(marker(-5), -0.5, 'a negative median stays at the low edge')
close(marker(-35), -0.5, 'a deeply negative median is not mirrored into 20-50%')
close(marker(0), -0.5, 'zero')
close(marker(20), 0.5, 'a boundary belongs to the upper bucket')
close(marker(100), 3.5, 'exactly 100% opens the last bucket')
close(marker(400), 4.5, 'an open upper end is capped at the edge')
assert.equal(medianPosition(edges.recoveryDistribution.buckets, Number.NaN), null)
close(medianPosition([{ lower: Number.NEGATIVE_INFINITY, upper: 20 }], 10.4), 0.02, 'a pre-fix in-memory bucket')
close(medianPosition(edges.crashDistribution.buckets, 18.7), 0.24, 'crash depth marker')
assert.deepEqual([[], [0.2], [-1.2, 0.4], [5], [-7], [33]].map(symmetricExtent), [1, 1, 2, 5, 10, 50])

/* ── factor statistics ──────────────────────────────────────────────── */

assert.equal(spearmanRankCorrelation([5, 5, 5, 5], [1, 2, 3, 4]), null, 'a constant factor has no correlation')
assert.equal(spearmanRankCorrelation([1, 2, 3, 4], [0, 0, 0, 0]), null, 'a constant outcome has no correlation')
assert.equal(spearmanRankCorrelation([1, 2], [1, 2]), null)
assert.equal(spearmanRankCorrelation([1, 2, 3, 4], [1, -1, -1, 1]), 0, 'a measured zero stays zero')
close(spearmanRankCorrelation([1, 2, 2, 3], [1, 2, 3, 4]), Math.sqrt(0.9), 'ties use average ranks')

assert.deepEqual(quintileSplit([1, 2, 3, 4]), { top: [], bottom: [] }, 'fewer than five')
assert.deepEqual(quintileSplit(Array(10).fill(1)), { top: [], bottom: [] }, 'a constant signal has no split')
assert.deepEqual(quintileSplit([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), { top: [8, 9], bottom: [0, 1] }, 'untied signals keep an exact fifth')
assert.deepEqual(quintileSplit([9, 8, 8, 8, 5, 4, 3, 2, 1, 0]), { top: [0, 1, 2, 3], bottom: [8, 9] }, 'a tied cutoff brings in its group')
assert.deepEqual(quintileSplit([1, 1, 1, 1, 1, 1, 1, 1, 1, 0]), { top: [], bottom: [] }, 'one group across both cutoffs')

const coverage = [{ eventId: 'E', evaluationHours: 4, totalUniverse: 10, eventEligible: 10, structuralLowConfirmed: 10 }] as unknown as EvaluationCoverage[]
const factorRows = (signals: number[], outcomes: number[], symbols: string[]) => signals.map((recoveryPct, i) => ({
  eventId: 'E', evaluationHours: 4, forwardHours: 12, symbol: symbols[i], recoveryPct, giveBackPct: recoveryPct,
  forwardReturnPct: outcomes[i], forwardVsBtcPct: outcomes[i],
})) as unknown as FactorObservation[]
const summary = (rows: FactorObservation[], key = 'recoveryPct') => summarizeFactors(rows, coverage)
  .find((row) => row.factorKey === key && row.target === 'forwardVsBtcPct') as FactorSummary
const alphabet = [...'ABCDEFGHIJ'], reversed = [...alphabet].reverse()
const outcomes = [5, -5, 4, -4, 3, -3, 2, -2, 1, -1]
const descending = [5, 4, 3, 2, 1, 0, -1, -2, -3, -4]

// Breaking ties by symbol gave `constantSignal` with `descending` a spread of +8 or −8 depending on the names.
const constantSignal = Array(10).fill(1) as number[], oneTied = [2, 1, 1, 1, 1, 1, 1, 1, 1, 0]
for (const key of ['recoveryPct', 'giveBackPct']) {
  for (const signals of [constantSignal, oneTied, [3, 3, 3, 2, 2, 2, 2, 1, 1, 1], [9, 8, 8, 8, 5, 4, 3, 2, 1, 0]]) {
    for (const returns of [outcomes, descending]) {
      const [first, renamed] = [alphabet, reversed].map((symbols) => summary(factorRows(signals, returns, symbols), key))
      assert.deepEqual(first, renamed, 'renaming symbols changes nothing')
      const shuffled = factorRows(signals, returns, alphabet).reverse()
      assert.deepEqual(summary(shuffled, key), first, 'input order changes nothing')
    }
  }
}
const contrast = summary(factorRows([3, 3, 3, 2, 2, 2, 2, 1, 1, 1], outcomes, alphabet))
assert.deepEqual([contrast.topQuintileCount, contrast.bottomQuintileCount, contrast.topMedian, contrast.bottomMedian, contrast.medianSpread], [3, 3, 4, -1, 5])
const unsplit = summary(factorRows(oneTied, outcomes, alphabet))
assert.deepEqual([unsplit.topQuintileCount, unsplit.medianSpread, unsplit.topHitRateVsBtcPct], [0, null, null])
assert.notEqual(unsplit.orientedSpearman, null, 'a missing split does not erase a defined correlation')

const constant = summary(factorRows(constantSignal, descending, alphabet))
assert.deepEqual([constant.spearman, constant.orientedSpearman, constant.medianSpread], [null, null, null])
const defined = summary(factorRows(descending, descending, alphabet))
const pooled = aggregateFactorEvents([{ ...constant, eventId: 'CONSTANT' }, defined])[0]
assert.deepEqual([pooled.eventCount, pooled.positiveEventICPct], [1, 100], 'an undefined IC is not a zero-IC event')
close(pooled.medianEventIC, 1, 'the undefined event does not dilute the median IC')

console.log('✓ event map, histogram and factor statistics verified')
