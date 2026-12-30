import { availableParallelism } from 'node:os'
import { createMath, nativeHistory, selectEngine } from '../compute/native.ts'
import type { MarketCandle } from '../binance/types.ts'
import type { HistoricalFeatureMatrix } from './historicalUniverse.ts'

export function replayEngine(mode?: string, workers = Math.min(4, availableParallelism())) {
  if (!Number.isInteger(workers) || workers < 1 || workers > 8) throw new Error('Replay workers must be 1 to 8')
  const engine = selectEngine(mode)
  return { engine, workers, math: createMath(engine), parallelism: 0 }
}
export type ReplayEngine = ReturnType<typeof replayEngine>

// Pack a bounded group at a time. The native threads process disjoint slices,
// while JS retains responsibility for membership, tie-breaking and time labels.
export function fillHistory(matrix: HistoricalFeatureMatrix, candles: Map<string, MarketCandle[]>, replay: ReplayEngine) {
  const { windowBars, intervalMs, liquidityLookbackDays, preCrashLookbackHours, emaWarmupBars } = matrix
  const required = Math.max(emaWarmupBars, Math.ceil(preCrashLookbackHours * 3_600_000 / intervalMs))
  const settings = [windowBars, intervalMs, liquidityLookbackDays, required, replay.workers, 0]
  const limit = 4 * 1024 * 1024
  const inputs = matrix.series.map(({ instrument }) => candles.get(instrument.symbol) ?? [])
  if (inputs.some(rows => 7 * rows.length + 7 > limit)) throw new RangeError('Series exceeds native replay limit, use AMT_COMPUTE_ENGINE=ts')
  for (let start = 0; start < inputs.length;) {
    let end = start, size = settings.length
    while (end < inputs.length) {
      const rows = inputs[end]
      const slots = rows.length ? 1 + rows.length * 7 : 0
      if (size + slots > limit) break
      size += slots
      end++
    }
    const batch = new Float64Array(size)
    batch.set(settings)
    let cursor = settings.length
    for (let i = start; i < end; i++) {
      const rows = inputs[i]
      if (!rows.length) continue
      batch[cursor++] = rows.length
      for (const row of rows) {
        batch[cursor++] = row.t
        batch[cursor++] = row.closeTime
        batch[cursor++] = row.h
        batch[cursor++] = row.c
        batch[cursor++] = row.quoteVolume
      }
      cursor += 2 * rows.length
    }
    if (size > settings.length) nativeHistory(batch)
    replay.parallelism = Math.max(replay.parallelism, batch[5])
    cursor = settings.length
    for (let i = start; i < end; i++) {
      const rows = inputs[i], { drawdowns, liquidity } = matrix.series[i]
      if (!rows.length) continue
      cursor += 1 + rows.length * 5
      for (let j = 0; j < rows.length; j++) {
        const dd = batch[cursor + j], volume = batch[cursor + rows.length + j]
        if (Number.isFinite(dd)) drawdowns.set(rows[j].t, dd)
        // The current volume can first affect membership at the NEXT open.
        if (Number.isFinite(volume)) liquidity.set(rows[j].closeTime + 1, volume)
      }
      cursor += rows.length * 2
    }
    start = end
  }
}
