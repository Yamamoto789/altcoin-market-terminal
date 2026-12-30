import type { MarketCandle } from '../binance/types.ts'
import type { MarketMath, StressMetrics } from './marketMath.ts'
import { unpackCandles, type CandlePatch } from '../services/candleTransfer.ts'

interface Series {
  rows: MarketCandle[]
  averages: Map<number, (number | null)[]>
  rolling?: { window: number; interval: number; values: Float64Array }
}

interface Section { values: number[]; metrics: StressMetrics }

// State lives exclusively inside one serial worker. Replace both maps every
// cycle, so delisted symbols and expired timestamps cannot accumulate.
export class IncrementalMarket {
  private series = new Map<string, Series>()
  private sections = new Map<number, Section>()

  begin(patches: Map<string, CandlePatch>, backend: MarketMath) {
    const previous = this.series, priorSections = this.sections
    const sections = this.sections = new Map<number, Section>()
    const current = this.series = new Map<string, Series>()
    const candles = new Map<string, MarketCandle[]>()
    const keys = new Map<MarketCandle[], string>()
    const stats = { barsSent: 0, barsReused: 0, emaReused: 0, rollingReused: 0, sectionsReused: 0, sectionsComputed: 0 }
    for (const [symbol, { drop, keep, tail }] of patches) {
      const old = previous.get(symbol)?.rows
      if (keep && (!old || drop + keep > old.length)) throw new Error('Missing snapshot delta baseline')
      const added = unpackCandles(tail)
      const rows = keep ? old!.slice(drop, drop + keep).concat(added) : added
      candles.set(symbol, rows)
      current.set(symbol, { rows, averages: new Map() })
      keys.set(rows, symbol)
      stats.barsSent += added.length
      stats.barsReused += keep
    }
    const math: MarketMath = {
      ...backend,
      ema(values, period, rows) {
        const key = rows && keys.get(rows)
        if (!key) return backend.ema(values, period)
        const target = current.get(key)!.averages
        const ready = target.get(period)
        if (ready) return ready
        const { drop, keep } = patches.get(key)!
        const old = previous.get(key)?.averages.get(period)
        // A shifted left edge changes the SMA seed and therefore every EMA.
        const seed = old?.[keep - 1]
        let result
        if (!drop && old && keep === values.length) {
          result = old.length === keep ? old : old.slice(0, keep)
          stats.emaReused += keep
        } else if (!drop && old && seed != null && backend.emaSuffix) {
          result = old.slice(0, keep).concat(backend.emaSuffix(values.slice(keep), period, seed))
          stats.emaReused += keep
        } else result = backend.ema(values, period)
        target.set(period, result)
        return result
      },
      drawdowns(rows, window, interval) {
        const key = keys.get(rows)
        if (!key) return backend.drawdowns(rows, window, interval)
        const series = current.get(key)!
        const ready = series.rolling
        if (ready && ready.window === window && ready.interval === interval) return ready.values
        const { drop, keep } = patches.get(key)!
        const old = previous.get(key)?.rolling
        let values
        if (old && old.window === window && old.interval === interval && window >= 1 && keep >= window) {
          values = new Float64Array(rows.length).fill(NaN)
          values.set(old.values.subarray(drop + window - 1, drop + keep), window - 1)
          stats.rollingReused += keep - window + 1
          if (keep < rows.length) {
            const suffix = backend.drawdowns(rows.slice(keep - window + 1), window, interval)
            values.set(suffix.subarray(window - 1), keep)
          }
        } else values = backend.drawdowns(rows, window, interval)
        series.rolling = { window, interval, values }
        return values
      },
      stress(values, timestamp) {
        if (timestamp === undefined) return backend.stress(values)
        const existing = sections.get(timestamp)
        const old = existing ?? priorSections.get(timestamp)
        if (old && old.values.length === values.length && values.every((v, i) => Object.is(v, old.values[i]))) {
          if (!existing) stats.sectionsReused++
          sections.set(timestamp, old)
          return old.metrics
        }
        const metrics = backend.stress(values)
        stats.sectionsComputed++
        sections.set(timestamp, { metrics, values })
        return metrics
      },
    }
    return { candles, math, stats }
  }
}
