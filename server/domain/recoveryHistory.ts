import type { BreadthTimelinePoint, EventPhase, MarketRegime, RecoveryAsset, SymbolDetail } from '../../handoff/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { median } from './statistics.ts'
import { recoveryRatio } from './recovery.ts'

export function regimeFor(pct: number): MarketRegime {
  if (pct < 20) return 'LOW_RECOVERY'
  if (pct < 50) return 'EARLY_RECOVERY'
  if (pct < 80) return 'BROAD_RECOVERY'
  return 'ADVANCED_RECOVERY'
}

// Replay the retained cohort in close-time order. A new trough is usable
// only after its confirmation closes. Never project the final low backwards.
export function recoveryHistory(assets: RecoveryAsset[], details: Map<string, SymbolDetail>,
  onset: number, detected: number, config: RecoveryModelConfig) {
  const rows = assets.map(asset => ({ series: details.get(asset.symbol)!.series,
    high: asset.crash.fomoHigh, low: Infinity }))
  const { intervalMs, structuralLowConfirmBars: lag } = config
  const end = Math.max(...rows.map(r => r.series.candles.at(-1)!.t))
  const timeline: BreadthTimelinePoint[] = []
  const phases: EventPhase[] = []
  let held = 0
  let closedAt: number | null = null
  for (let t = Math.min(onset, end - 191 * intervalMs); t <= end; t += intervalMs) {
    const at = t + intervalMs - 1
    const values: number[] = []
    let above20 = 0, above200 = 0, count20 = 0, count200 = 0, recovery50 = 0
    if (t >= onset + lag * intervalMs) for (const row of rows) {
      const { candles, ema20, ema200 } = row.series
      const i = (t - candles[0].t) / intervalMs
      if (!candles[i] || i < lag) continue
      const candidate = candles[i - lag].c
      if (candidate < row.low && (row.high - candidate) / row.high * 100 >= config.minSymbolDrawdownPct) {
        let confirmed = true
        for (let j = i - lag + 1; j <= i; j++) if (candles[j].c <= candidate) confirmed = false
        if (confirmed) row.low = candidate
      }
      if (!Number.isFinite(row.low) || at < detected) continue
      const close = candles[i].c
      const value = recoveryRatio(close, row.low, row.high)
      values.push(value)
      if (value > 50) recovery50++
      if (ema20[i] != null) {
        count20++
        if (close > ema20[i]!) above20++
      }
      if (ema200[i] != null) {
        count200++
        if (close > ema200[i]!) above200++
      }
    }
    const count = values.length
    const mid = count ? median(values) : null
    const regime = mid === null ? null : regimeFor(mid)
    if (t > end - 192 * intervalMs) timeline.push({ t: at, regime, eligible: count,
      aboveEma20Pct: count20 ? above20 / count20 * 100 : null,
      aboveEma200Pct: count200 ? above200 / count200 * 100 : null,
      recoveryGt50Pct: count ? recovery50 / count * 100 : null })
    if (closedAt !== null) continue
    const prev = phases.at(-1)
    if (prev && prev.regime !== regime && prev.endedAt === null) prev.endedAt = at
    if (regime && (!prev || prev.endedAt !== null)) {
      phases.push({ regime, startedAt: at, endedAt: null, headline: regime.replaceAll('_', ' '),
        detail: '', recoveryPct: mid!, sample: count })
    }
    held = count * 100 >= assets.length * config.eventMinCoveragePct && mid !== null && mid >= config.eventCloseRecoveryPct ? held + 1 : 0
    if (held >= config.eventCloseHoldBars) {
      closedAt = at
      phases.at(-1)!.endedAt = at
    }
  }
  return { timeline, phases, closedAt }
}
