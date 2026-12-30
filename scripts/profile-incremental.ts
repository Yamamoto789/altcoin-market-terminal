// Exercise real worker transport, computation and encoding in isolation.
// Synthetic 15-minute closes. No local database, venue or research inputs.
import assert from 'node:assert/strict'
import { resolveModelConfig } from '../server/config/modelSettings.ts'
import { SnapshotEngine } from '../server/services/snapshotEngine.ts'
import { median } from '../server/domain/statistics.ts'

const model = resolveModelConfig({})
const bars = 500
const symbols = 500
const rounds = 6
const ranking = Array.from({ length: symbols }, (_, k) => ({
  symbol: 'AA' + k + 'USDT', baseAsset: 'AA' + k, quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING',
}))
function bar(i: number, k: number) {
  const t = Date.UTC(2025, 9, 1) + i * model.intervalMs
  const c = 100 + Math.sin(i / 12 + k) + k * 0.01
  return { t, closeTime: t + model.intervalMs - 1, c, o: c, h: c + 1, l: c - 1, v: 100, takerBuyBase: 50, quoteVolume: c * 100 }
}
const candles = new Map(ranking.map(({ symbol }, k) => [symbol, Array.from({ length: bars }, (_, i) => bar(i, k))]))
const input = { ranking, candles, tickers: new Map(), failures: new Map() }
const warm = new SnapshotEngine()
const timings = { incremental: [] as number[], cold: [] as number[] }
try {
  await warm.run(input, model)
  for (let round = 0; round < rounds; round++) {
    ranking.forEach(({ symbol }, k) => candles.set(symbol, [...candles.get(symbol)!.slice(1), bar(bars + round, k)]))
    const cold = new SnapshotEngine()
    const run = async (kind: keyof typeof timings) => {
      const start = performance.now()
      const result = await (kind === 'incremental' ? warm : cold).run(input, model)
      timings[kind].push(performance.now() - start)
      return result
    }
    try {
      const [a, b] = round % 2 ? [await run('incremental'), await run('cold')] : [await run('cold'), await run('incremental')]
      assert.equal(a.kind, 'none')
      assert.deepEqual(a, b)
      assert.equal(warm.status().lastBatch?.barsSent, symbols)
      assert.equal(warm.status().lastBatch?.sectionsComputed, 1)
    } finally { await cold.stop() }
  }
  console.log(JSON.stringify({ symbols, bars, rounds, ...warm.status(), coldMs: median(timings.cold),
    incrementalMs: median(timings.incremental), samplesMs: timings }))
} finally { await warm.stop() }
