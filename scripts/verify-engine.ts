import assert from 'node:assert/strict'
import type { MarketCandle } from '../server/binance/types.ts'
import { resolveModelConfig } from '../server/config/modelSettings.ts'
import { computeSnapshot } from '../server/domain/computeSnapshot.ts'
import { encodeSnapshot } from '../server/storage/snapshotCodec.ts'
import { packCandles, unpackCandles, candlePatch } from '../server/services/candleTransfer.ts'
import { SnapshotEngine } from '../server/services/snapshotEngine.ts'
import { replayEngine } from '../server/research/replayEngine.ts'
import { buildHistoricalFeatureMatrix } from '../server/research/historicalUniverse.ts'
import { runMultiEventValidation } from '../server/research/researchPipeline.ts'

const config = resolveModelConfig({})
const step = config.intervalMs
const instruments = ['BTC', 'ETH', ...Array.from({ length: 12 }, (_, i) => 'TEST' + i)].map(baseAsset => ({
  symbol: baseAsset + 'USDT', baseAsset, quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING',
}))
function bar(i: number, k: number): MarketCandle {
  const t = Date.UTC(2026, 0, 1) + i * step
  const c = (i < 300 ? 100 : i === 300 ? 61 : 80 + k / 2) + Math.sin(i + k) * 0.1
  return { t, closeTime: t + step - 1, c, h: c * 1.01, l: c * 0.99, o: c, v: 5, takerBuyBase: 1, quoteVolume: c * 5 }
}
const long = Array.from({ length: 2880 }, (_, i) => bar(i, 0))
const baseline = new Float64Array(packCandles(long, true))
const initial = candlePatch(undefined, baseline)
assert(initial.tail instanceof SharedArrayBuffer)
assert.equal(initial.tail, baseline.buffer)
assert.deepEqual(unpackCandles(initial.tail), long)
long[2879].v += 1
const delta = candlePatch(baseline, new Float64Array(packCandles(long)))
assert.equal(delta.keep, 2879)
assert(delta.tail instanceof ArrayBuffer)
assert.deepEqual(unpackCandles(delta.tail), long.slice(-1))

const candles = new Map(instruments.map(({ symbol }, k) => [symbol, Array.from({ length: 400 }, (_, i) => bar(i, k))]))
const input = { candles, ranking: instruments.slice(2), failures: new Map<string, string>(), tickers: new Map() }
const engine = new SnapshotEngine()
async function compare() {
  const actual = await engine.run(input, config)
  assert.deepEqual(actual, computeSnapshot(input, config, encodeSnapshot))
  return engine.status().lastBatch!
}
try {
  assert.equal((await compare()).barsSent, 5600)
  assert.equal((await compare()).barsSent, 0)
  instruments.forEach(({ symbol }, k) => candles.set(symbol, [...candles.get(symbol)!, bar(400, k)]))
  const appended = await compare()
  assert.equal(appended.barsSent, 14)
  assert.equal(appended.sectionsComputed, 1)
  assert.equal(appended.sectionsReused, 377)
  if (engine.engine !== 'ts') assert.equal(appended.emaReused, 9600)
  for (const [symbol, rows] of candles) candles.set(symbol, rows.slice(1))
  const shifted = await compare()
  assert.equal(shifted.emaReused, 0)
  assert.equal(shifted.barsSent, 0)
  assert(shifted.rollingReused > 0)
  const key = instruments[2].symbol
  const corrected = candles.get(key)!.slice()
  corrected[230] = { ...corrected[230], h: 120, takerBuyQuote: 0, tradeCount: 0 }
  candles.set(key, corrected)
  assert.equal((await compare()).barsSent, 170)
  corrected[301].quoteVolume++
  assert.equal((await compare()).barsSent, 99, 'an in-place volume correction invalidates its suffix')
  candles.delete(key)
  await compare()
  candles.set(key, corrected)
  assert.equal((await compare()).barsSent, 400)
  assert.equal(engine.status().workerStarts, 1)
  await engine.stop()
  assert(!engine.status().running)
  assert.equal((await compare()).barsSent, 5600)
  assert.equal(engine.status().workerStarts, 2)
  const busy = engine.run(input, config)
  await assert.rejects(engine.run(input, config), /already in use/)
  await engine.stop()
  assert(!engine.status().running)
  assert.deepEqual(await busy, computeSnapshot(input, config, encodeSnapshot))
  // Simulate a failed worker using a malformed synthetic ranking entry.
  await assert.rejects(engine.run({ ...input, ranking: [null!] }, config))
  assert.equal((await compare()).barsSent, 5600)
  assert.equal(engine.status().workerStarts, 4)
  console.log('Worker snapshot parity, append, rotation, correction, removal and restart passed', engine.engine, appended)
} finally { await engine.stop() }

for (const invalid of [0, 2.5, 9, NaN]) assert.throws(() => replayEngine('ts', invalid), /1 to 8/)
const replay = replayEngine(undefined, 3)
const universe = { intervalMs: step, liquidityLookbackDays: 2, preCrashLookbackHours: 48, emaWarmupBars: 200, universeSize: 10 }
const history = { instruments, candles, universe, windowBars: 24 }
assert.deepEqual(buildHistoricalFeatureMatrix({ ...history, replay }), buildHistoricalFeatureMatrix(history))
if (replay.engine === 'native') assert.equal(replay.parallelism, 3)
const research = {
  from: bar(220, 0).t, to: bar(399, 0).t, liquidityLookbackDays: 2, universeSize: 10, evaluationHours: [2, 4],
  forwardHours: [6, 12], stressProfile: 'PHASE2_LIVE', eventStress: config.eventStress, cooldownBars: 4,
}
const job = { instruments, candles, research, model: { ...config, preCrashLookbackHours: 48 }, writeOutputs: false }
const reference = await runMultiEventValidation(job)
const accelerated = await runMultiEventValidation({ ...job, replay })
assert(reference.events.length > 0 && reference.observations.length > 0)
assert.deepEqual(accelerated, {
  ...reference,
  summary: {
    ...reference.summary, generatedAt: accelerated.summary.generatedAt,
    computation: { engine: replay.engine, featureThreads: replay.parallelism },
  },
})
for (const [i, symbol] of instruments.slice(2).entries()) {
  const rows = candles.get(symbol.symbol)!
  rows.splice(50 + i, 1)
  rows[88].closeTime++
  rows[100].h = NaN
  rows[133].quoteVolume = -1
}
assert.deepEqual(buildHistoricalFeatureMatrix({ ...history, replay }), buildHistoricalFeatureMatrix(history))
console.log('Replay parity with gaps and malformed bars passed', replay.engine, replay.parallelism, 'threads', reference.observations.length, 'observations')

// 208 symbols fit in one native buffer. The two remaining symbols exercise
// a second batch with fewer non-empty series than requested threads.
if (process.argv.includes('--large-replay')) {
  const workers = replayEngine('native', 8)
  const fixtures = Array.from({ length: 3 }, (_, k) => Array.from({ length: 2880 }, (_, i) => bar(i, k)))
  const assets = Array.from({ length: 210 }, (_, i) => ({
    ...instruments[2], symbol: 'BATCH' + i + 'USDT', baseAsset: 'BATCH' + i,
  }))
  const large = {
    universe: { ...universe, liquidityLookbackDays: 7, universeSize: assets.length },
    candles: new Map(assets.map(({ symbol }, i) => [symbol, fixtures[i % fixtures.length]])), windowBars: 24,
  }
  const expected = buildHistoricalFeatureMatrix({ ...large, instruments: assets.slice(0, 3) })
  const actual = buildHistoricalFeatureMatrix({ ...large, instruments: assets, replay: workers })
  assert.equal(actual.series.length, assets.length)
  assert.equal(workers.parallelism, 8)
  for (const [i, row] of actual.series.entries()) {
    assert.deepEqual(row, { ...expected.series[i % fixtures.length], instrument: assets[i] })
  }
  console.log('Native multi-batch replay passed for 210 symbols, 604800 bars and 8 threads')
}
