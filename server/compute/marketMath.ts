import type { MarketCandle } from '../binance/types.ts'
import { ema } from '../domain/ema.ts'
import { mad, median, percentile } from '../domain/statistics.ts'

export interface StressMetrics {
  medianDrawdownPct: number
  drawdownP25Pct: number
  drawdownP10Pct: number
  breadthDown10Pct: number
  breadthDown15Pct: number
  breadthDown20Pct: number
  breadthDown30Pct: number
  crossSectionDispersion: number
}

// Only numeric batches cross this boundary. NaN denotes an unavailable
// rolling window or insufficient peers, never a zero-valued observation.
export interface MarketMath {
  ema(values: number[], period: number, candles?: MarketCandle[]): (number | null)[]
  emaSuffix?(values: number[], period: number, seed: number): number[]
  drawdowns(candles: MarketCandle[], window: number, intervalMs: number): Float64Array
  stress(values: number[], timestamp?: number): StressMetrics
  peerMedians(values: number[]): Float64Array
}

export const typescriptMath: MarketMath = {
  ema,
  drawdowns(candles, window, intervalMs) {
    const out = new Float64Array(candles.length).fill(NaN)
    const deque: number[] = []
    let first = 0, runStart = 0
    for (let i = 0; i < candles.length; i++) {
      if (i && candles[i].t - candles[i - 1].t !== intervalMs) runStart = i
      while (first < deque.length && deque[first] <= i - window) first++
      while (deque.length > first && candles[deque.at(-1)!].h <= candles[i].h) deque.pop()
      deque.push(i)
      if (i - runStart + 1 < window) continue
      const high = candles[deque[first]].h
      if (high > 0) out[i] = (candles[i].c - high) / high * 100
    }
    return out
  },
  stress(values) {
    const breadth = (threshold: number) => values.length ? values.filter(v => v <= threshold).length / values.length * 100 : 0
    return {
      medianDrawdownPct: median(values), drawdownP25Pct: percentile(values, 0.25), drawdownP10Pct: percentile(values, 0.10),
      breadthDown10Pct: breadth(-10), breadthDown15Pct: breadth(-15), breadthDown20Pct: breadth(-20), breadthDown30Pct: breadth(-30),
      crossSectionDispersion: mad(values),
    }
  },
  peerMedians(values) {
    const out = new Float64Array(values.length)
    if (values.length < 3) return out.fill(NaN)
    const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b])
    const mid = (order.length - 2) / 2
    for (const [rank, symbol] of order.entries()) {
      const peer = (k: number) => values[order[k < rank ? k : k + 1]]
      out[symbol] = (peer(Math.floor(mid)) + peer(Math.ceil(mid))) / 2
    }
    return out
  },
}
