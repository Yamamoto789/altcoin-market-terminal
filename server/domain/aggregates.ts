import type {
  BreadthMetric, CrashSeverity, Distribution, EmaState, MarketEvent, MarketMapPoint,
  MarketRegime, OverviewSnapshot, Quadrant, QuadrantAggregate, QuickFilter,
  RecoveryAsset, RecoveryState, RotationPage, RotationQuery, Sector, SectorAggregate,
  SortKey, SymbolDetail,
} from '../../handoff/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { median, percentile } from './statistics.ts'

const SECTORS: Sector[] = ['L1', 'L2', 'Meme', 'DeFi', 'AI', 'Gaming', 'Other']

export const QUICK_FILTERS: Record<QuickFilter, (asset: RecoveryAsset) => boolean> = {
  LEADERS: (asset) => asset.trend.state === 'LEADER',
  STRONG_RECOVERY: (asset) => asset.recovery.recoveryPct >= 80,
  EMA200_RECLAIM: (asset) => asset.trend.state === 'RECLAIM' || asset.trend.state === 'TREND_RECOVERED',
  EMA200_REJECTED: (asset) => asset.trend.state === 'EMA200_REJECTED',
  NEW_HIGH: (asset) => asset.recovery.state === 'NEW_HIGH',
  EXTREME_CRASH: (asset) => asset.crash.severity === 'EXTREME',
  HIGH_ALPHA: (asset) => asset.relative.alphaZ >= 1.5,
  LOSING_BID: (asset) => asset.relative.alphaZ <= -1,
}

export function regimeFor(medianRecoveryPct: number): MarketRegime {
  if (medianRecoveryPct < 20) return 'DELEVERAGING'
  if (medianRecoveryPct < 50) return 'EARLY_RECOVERY'
  if (medianRecoveryPct < 80) return 'BROAD_RECOVERY'
  return 'ROTATION'
}

function eventCloseAt(assets: RecoveryAsset[], details: Map<string, SymbolDetail>, config: RecoveryModelConfig): number | null {
  if (assets.length === 0) return null
  const common = details.get(assets[0].symbol)?.series.candles.map((candle) => candle.t) ?? []
  let held = 0
  for (const timestamp of common) {
    const values = assets.flatMap((asset) => {
      if (timestamp < asset.crash.crashLowAt + config.structuralLowConfirmBars * config.intervalMs) return []
      const series = details.get(asset.symbol)!.series.candles
      const candle = series[(timestamp - series[0].t) / config.intervalMs]
      if (!candle) return []
      return [((candle.c - asset.crash.structuralLow) / (asset.crash.fomoHigh - asset.crash.structuralLow)) * 100]
    })
    if (values.length && values.length * 100 >= assets.length * config.eventMinCoveragePct && median(values) >= config.eventCloseRecoveryPct) held += 1
    else held = 0
    if (held >= config.eventCloseHoldBars) return timestamp + config.intervalMs - 1
  }
  return null
}

export function buildEvent(
  eventStart: number, stressPeakAt: number, assets: RecoveryAsset[], details: Map<string, SymbolDetail>, config: RecoveryModelConfig,
  eventDetectedAt = eventStart,
): MarketEvent {
  if (!assets.length) throw new Error('An event requires a confirmed recovery sample')
  const recoveries = assets.map((asset) => asset.recovery.recoveryPct)
  const drawdowns = assets.map((asset) => asset.crash.drawdownPct)
  const medianRecoveryPct = median(recoveries)
  const regime = regimeFor(medianRecoveryPct)
  const closedAt = eventCloseAt(assets, details, config)
  return {
    id: assets[0].eventId,
    status: closedAt === null ? 'ACTIVE' : 'CLOSED', regime, regimeSince: eventStart,
    startedAt: eventStart, eventOnsetAt: eventStart, eventDetectedAt, stressPeakAt, closedAt, interval: config.interval, universeSize: assets.length,
    medianDrawdownPct: median(drawdowns), medianRecoveryPct,
    severeCrashCount: assets.filter((asset) => ['SEVERE', 'EXTREME'].includes(asset.crash.severity)).length,
    newHighCount: assets.filter((asset) => asset.recovery.state === 'NEW_HIGH').length,
    recoveryP25Pct: percentile(recoveries, 0.25), recoveryP75Pct: percentile(recoveries, 0.75),
    phases: [{ regime, startedAt: eventStart, endedAt: closedAt, headline: regime.replaceAll('_', ' '), detail: `Current regime from median closed-bar recovery of ${medianRecoveryPct.toFixed(1)}%.` }],
  }
}

function distribution(values: number[], definitions: { key: string; lower: number; upper: number | null; severity?: CrashSeverity }[]): Distribution {
  const buckets = definitions.map((definition) => {
    const count = values.filter((value) => value >= definition.lower && (definition.upper === null || value < definition.upper)).length
    return { ...definition, count, pct: values.length ? count / values.length * 100 : 0 }
  })
  return { buckets, median: median(values), p25: percentile(values, 0.25), p75: percentile(values, 0.75) }
}

function breadthMetric(key: BreadthMetric['key'], label: string, count: number, universeSize: number, inverted = false): BreadthMetric {
  return { key, label, count, universeSize, pct: universeSize ? count / universeSize * 100 : 0, delta1hPp: null, inverted }
}

function buildSectors(assets: RecoveryAsset[]): SectorAggregate[] {
  return SECTORS.map((sector) => {
    const members = assets.filter((asset) => asset.sector === sector)
    const alpha = median(members.map((asset) => asset.relative.deleveragingAlphaPct))
    return {
      sector, count: members.length,
      medianRecoveryPct: median(members.map((asset) => asset.recovery.recoveryPct)),
      aboveEma200Pct: members.length ? members.filter((asset) => asset.trend.aboveEma200).length / members.length * 100 : 0,
      medianAlphaPct: alpha, leaderCount: members.filter((asset) => asset.trend.state === 'LEADER').length,
      trend: alpha >= 5 ? 'ROTATING_IN' : alpha <= -5 ? 'LAGGING' : 'IN_LINE',
    }
  })
}

export function buildOverview(event: MarketEvent, assets: RecoveryAsset[], details: Map<string, SymbolDetail>): OverviewSnapshot {
  const n = assets.length
  const metrics: BreadthMetric[] = [
    breadthMetric('ABOVE_EMA200', 'Above EMA200', assets.filter((asset) => asset.trend.aboveEma200).length, n),
    breadthMetric('ABOVE_EMA20', 'Above EMA20', assets.filter((asset) => asset.trend.aboveEma20).length, n),
    breadthMetric('RECOVERY_GT_50', 'Recovery > 50%', assets.filter((asset) => asset.recovery.recoveryPct > 50).length, n),
    breadthMetric('RECOVERY_GT_80', 'Recovery > 80%', assets.filter((asset) => asset.recovery.recoveryPct > 80).length, n),
    breadthMetric('NEW_HIGH', 'New high', assets.filter((asset) => asset.recovery.state === 'NEW_HIGH').length, n),
    breadthMetric('BELOW_CRASH_MIDPOINT', 'Below crash midpoint', assets.filter((asset) => asset.recovery.recoveryPct < 50).length, n, true),
  ]
  const timestamps = [...new Set([...details.values()].flatMap((detail) => detail.series.candles.slice(-192).map((candle) => candle.t)))].sort((a, b) => a - b).slice(-192)
  const timeline = timestamps.map((t) => {
    let eligible = 0, above20 = 0, above200 = 0, recovery50 = 0
    const recoveries: number[] = []
    for (const asset of assets) {
      const detail = details.get(asset.symbol)!
      const index = (t - detail.series.candles[0].t) / 900_000
      if (!detail.series.candles[index] || t < asset.crash.crashLowAt) continue
      eligible += 1
      const close = detail.series.candles[index].c
      const e20 = detail.series.ema20[index]
      const e200 = detail.series.ema200[index]
      if (e20 !== null && close > e20) above20 += 1
      if (e200 !== null && close > e200) above200 += 1
      const recovery = ((close - asset.crash.structuralLow) / (asset.crash.fomoHigh - asset.crash.structuralLow)) * 100
      recoveries.push(recovery)
      if (recovery > 50) recovery50 += 1
    }
    return { t, aboveEma20Pct: eligible ? above20 / eligible * 100 : 0, aboveEma200Pct: eligible ? above200 / eligible * 100 : 0, recoveryGt50Pct: eligible ? recovery50 / eligible * 100 : 0, regime: regimeFor(median(recoveries)) }
  })
  return {
    event, breadth: { eventId: event.id, metrics, timeline },
    recoveryDistribution: distribution(assets.map((asset) => asset.recovery.recoveryPct), [
      { key: '<20%', lower: Number.NEGATIVE_INFINITY, upper: 20 }, { key: '20-50%', lower: 20, upper: 50 },
      { key: '50-80%', lower: 50, upper: 80 }, { key: '80-100%', lower: 80, upper: 100 }, { key: '>100%', lower: 100, upper: null },
    ]),
    crashDistribution: distribution(assets.map((asset) => Math.abs(asset.crash.drawdownPct)), [
      { key: '15-20%', lower: 15, upper: 20, severity: 'MILD' }, { key: '20-30%', lower: 20, upper: 30, severity: 'CRASH' },
      { key: '30-50%', lower: 30, upper: 50, severity: 'SEVERE' }, { key: '>50%', lower: 50, upper: null, severity: 'EXTREME' },
    ]),
    sectors: buildSectors(assets),
    topAlpha: [...assets].sort((a, b) => b.relative.deleveragingAlphaPct - a.relative.deleveragingAlphaPct || a.symbol.localeCompare(b.symbol)).slice(0, 6),
    bottomAlpha: [...assets].sort((a, b) => a.relative.deleveragingAlphaPct - b.relative.deleveragingAlphaPct || a.symbol.localeCompare(b.symbol)).slice(0, 6),
  }
}

const valueForSort = (asset: RecoveryAsset, key: SortKey): number | string | null => {
  switch (key) {
    case 'rotationRank': return asset.rotationRank
    case 'symbol': return asset.symbol
    case 'lastPrice': return asset.lastPrice
    case 'change24hPct': return asset.change24hPct
    case 'drawdownPct': return asset.crash.drawdownPct
    case 'recoveryPct': return asset.recovery.recoveryPct
    case 'recoveryPercentile': return asset.recovery.recoveryPercentile
    case 't80Hours': return asset.recovery.t80Hours
    case 'deleveragingAlphaPct': return asset.relative.deleveragingAlphaPct
    case 'alphaZ': return asset.relative.alphaZ
    case 'vsSectorPct': return asset.relative.vsSectorPct
    case 'volumeZ': return asset.flow.volumeZ
    case 'takerBuyRatio': return asset.flow.takerBuyRatio
  }
}

export function filterRotation(assets: RecoveryAsset[], query: RotationQuery): RotationPage {
  const filtered = assets.filter((asset) => {
    if (query.sector && query.sector !== 'All' && asset.sector !== query.sector) return false
    if (query.quickFilter && !QUICK_FILTERS[query.quickFilter](asset)) return false
    if (query.search && !asset.symbol.toLowerCase().includes(query.search.trim().toLowerCase())) return false
    if (query.minLiquidityUsd !== undefined && (asset.quoteVolume24h ?? -Infinity) < query.minLiquidityUsd) return false
    if (query.crashSeverity?.length && !query.crashSeverity.includes(asset.crash.severity)) return false
    if (query.recoveryState?.length && !query.recoveryState.includes(asset.recovery.state)) return false
    if (query.emaState?.length && !query.emaState.includes(asset.trend.state)) return false
    if (query.minVolumeZ !== undefined && (asset.flow.volumeZ ?? -Infinity) < query.minVolumeZ) return false
    return true
  })
  const sortKey = query.sortKey ?? 'rotationRank'
  const direction = query.sortDir === 'desc' ? -1 : 1
  filtered.sort((a, b) => {
    const av = valueForSort(a, sortKey), bv = valueForSort(b, sortKey)
    if (av === null) return bv === null ? a.symbol.localeCompare(b.symbol) : 1
    if (bv === null) return -1
    const compared = typeof av === 'string' && typeof bv === 'string' ? av.localeCompare(bv) : Number(av) - Number(bv)
    return compared * direction || a.symbol.localeCompare(b.symbol)
  })
  const offset = Math.max(0, query.offset ?? 0)
  const limit = Math.max(0, query.limit ?? filtered.length)
  return {
    rows: filtered.slice(offset, offset + limit), matched: filtered.length, universeSize: assets.length,
    summary: {
      medianRecoveryPct: median(filtered.map((asset) => asset.recovery.recoveryPct)),
      medianAlphaPct: median(filtered.map((asset) => asset.relative.deleveragingAlphaPct)),
      aboveEma200Count: filtered.filter((asset) => asset.trend.aboveEma200).length,
      newHighCount: filtered.filter((asset) => asset.recovery.state === 'NEW_HIGH').length,
    },
  }
}

const quadrantFor = (x: number, y: number): Quadrant => x >= 50 ? (y >= 0 ? 'LEADER' : 'MARKET_BETA') : (y >= 0 ? 'EARLY_TURN' : 'LAGGARD')

export function buildMarketMap(assets: RecoveryAsset[]) {
  const points: MarketMapPoint[] = assets.map((asset) => ({
    symbol: asset.symbol, base: asset.base, sector: asset.sector,
    x: asset.recovery.recoveryPercentile, y: asset.relative.deleveragingAlphaPct, size: asset.quoteVolume24h ?? 0,
    emaState: asset.trend.state, recoveryPct: asset.recovery.recoveryPct,
    quadrant: quadrantFor(asset.recovery.recoveryPercentile, asset.relative.deleveragingAlphaPct),
  }))
  const names: Quadrant[] = ['LEADER', 'MARKET_BETA', 'EARLY_TURN', 'LAGGARD']
  const quadrants: QuadrantAggregate[] = names.map((quadrant) => {
    const members = points.filter((point) => point.quadrant === quadrant)
    return { quadrant, count: members.length, medianRecoveryPct: median(members.map((point) => point.recoveryPct)), medianAlphaPct: median(members.map((point) => point.y)) }
  })
  return { points, quadrants }
}

export type { EmaState, RecoveryState }
