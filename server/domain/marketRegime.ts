import type { MarketRegimeV2, PriceSignal, RegimeWindow } from '../../handoff/regime.ts'
import type { MarketCandle, BinanceSymbol } from '../binance/types.ts'
import { sectorFor } from '../config/sectors.ts'
import { median } from './statistics.ts'

const horizons = [['15m', 1], ['1h', 4], ['4h', 16], ['24h', 96]] as const
const change = (end: number, start: number) => (end / start - 1) * 100
const share = <T>(rows: T[], test: (row: T) => boolean) => 100 * rows.filter(test).length / rows.length

// Compare each contract with its own preceding non-overlapping windows.
// No current-bar return, high or volume enters the baseline.
function measure(c: MarketCandle[], n: number) {
  const end = c.length - 1
  const start = end - n
  if (start < n * 4) return null
  const previous = c.slice(start - n + 1, start + 1)
  const current = c.slice(start + 1)
  const history: number[] = []
  const volumes: number[] = []
  const volume = (bars: MarketCandle[]) => bars.reduce((sum, b) => sum + b.quoteVolume, 0)
  for (let i = start; i >= n && history.length < 24; i -= n) {
    history.push(Math.abs(change(c[i].c, c[i - n].c)))
    volumes.push(volume(c.slice(i - n + 1, i + 1)))
  }
  const baseline = median(volumes)
  const normal = median(history)
  const threshold = Math.max(0.6 * Math.sqrt(n), normal * 2.5)
  const move = change(c[end].c, c[start].c)
  const previousHigh = Math.max(c[start - n].c, ...previous.map(b => b.h))
  const peak = Math.max(...current.map(b => b.h), c[start].c)
  const range = change(Math.max(...current.map(b => b.h)), Math.min(...current.map(b => b.l)))
  return {
    move, threshold, baselineWindows: history.length, volumeRatio: baseline > 0 ? volume(current) / baseline : null,
    shock: change(c[end].c, peak) <= -Math.max(threshold * 1.5, 5),
    breaking: c[end].c > previousHigh && move >= threshold,
    recovering: change(c[start].c, previousHigh) <= -threshold && move >= threshold / 2,
    compressed: normal > 0 && range <= normal * 0.6,
  }
}

export function marketRegime(
  series: Map<string, MarketCandle[]>, ranking: Pick<BinanceSymbol, 'symbol' | 'baseAsset'>[],
  btc: MarketCandle[] | undefined, asOf: number, minimumCoverage: number,
): MarketRegimeV2 {
  const windows = horizons.map(([horizon, n]): RegimeWindow => {
    const rows = ranking.flatMap(({symbol, baseAsset}) => {
      const candles = series.get(symbol)
      if (candles?.at(-1)?.closeTime !== asOf) return []
      const point = measure(candles, n)
      return point ? [{ ...point, sector: sectorFor(baseAsset) }] : []
    })
    const eligible = rows.length
    if (eligible < 3 || eligible * 100 < ranking.length * minimumCoverage) return {
      horizon, eligible, medianPct: null, selloffPct: null, baselineWindows: null, advancingPct: null, thresholdPct: null, btcPct: null,
      volumeRatio: null, leadingSector: null, signals: ['INSUFFICIENT_DATA'],
    }
    const medianPct = median(rows.map(r => r.move))
    const thresholdPct = median(rows.map(r => r.threshold))
    const advancingPct = share(rows, r => r.move > 0)
    const volumes = rows.flatMap(r => r.volumeRatio === null ? [] : [r.volumeRatio])
    const volumeRatio = volumes.length * 100 >= eligible * minimumCoverage ? median(volumes) : null
    const btcPct = btc && btc.length > n && btc.at(-1)?.closeTime === asOf
      ? change(btc.at(-1)!.c, btc.at(-1 - n)!.c) : null
    const signals: PriceSignal[] = []
    const breadth = share(rows, r => r.shock)
    if (breadth >= 35) signals.push('BROAD_SELLOFF')
    else if (breadth > 0) signals.push('IDIOSYNCRATIC_CRASH')
    if (medianPct >= thresholdPct && advancingPct >= 70) signals.push('RISK_ON')
    if (medianPct <= -thresholdPct && share(rows, r => r.move < 0) >= 70) signals.push('RISK_OFF')
    if (share(rows, r => r.recovering) >= 60) signals.push('BROAD_RECOVERY')
    if (share(rows, r => r.breaking) >= 60 && volumeRatio !== null && volumeRatio >= 1.5) signals.push('BREAKOUT')
    if (advancingPct >= 80 && medianPct >= thresholdPct * 2 && volumeRatio !== null && volumeRatio >= 2) signals.push('FOMO')
    if (share(rows, r => r.compressed) >= 70) signals.push('COMPRESSION')
    if (btcPct !== null && medianPct > 0 && medianPct - btcPct >= thresholdPct && advancingPct >= 60) signals.push('ALT_ROTATION')
    const leaders = [...new Set(rows.map(r => r.sector))].flatMap(sector => {
      if (sector === 'Other') return []
      const group = rows.filter(r => r.sector === sector)
      if (group.length < 3 || rows.length - group.length < 3) return []
      const move = median(group.map(r => r.move))
      return move > 0 && move - medianPct >= thresholdPct && share(group, r => r.move > 0) >= 60
        ? [{ sector, move }] : []
    }).sort((a, b) => b.move - a.move || a.sector.localeCompare(b.sector))
    if (leaders.length) signals.push('SECTOR_ROTATION')
    return { horizon, eligible, medianPct, selloffPct: breadth, baselineWindows: Math.min(...rows.map(r => r.baselineWindows)), advancingPct, btcPct, thresholdPct, volumeRatio,
      leadingSector: leaders[0]?.sector ?? null, signals: signals.length ? signals : ['NEUTRAL'] }
  })
  return { version: 2, asOf, total: ranking.length, windows, evidence: null }
}
