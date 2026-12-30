import { resolveModelConfig } from '../config/modelSettings.ts'
import { recoveryHistory } from './recoveryHistory.ts'
export { regimeFor } from './recoveryHistory.ts'
import type {
  BreadthMetric, CrashSeverity, Distribution, EmaState, MarketEvent, MarketMapPoint,
  OverviewSnapshot, Quadrant, QuadrantAggregate, QuickFilter,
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

export function buildEvent(
  eventStart: number, stressPeakAt: number, assets: RecoveryAsset[], details: Map<string, SymbolDetail>, config: RecoveryModelConfig,
  eventDetectedAt = eventStart, history = recoveryHistory(assets, details, eventStart, eventDetectedAt, config),
): MarketEvent {
  if (!assets.length) throw new Error('An event requires a confirmed recovery sample')
  const recoveries = assets.map((asset) => asset.recovery.recoveryPct)
  const drawdowns = assets.map((asset) => asset.crash.drawdownPct)
  const medianRecoveryPct = median(recoveries)
  const { phases, closedAt } = history
  const current = phases.at(-1)
  if (!current) throw new Error('Missing confirmed recovery phase')
  const regime = current.regime
  return {
    id: assets[0].eventId,
    status: closedAt === null ? 'ACTIVE' : 'CLOSED', regime, regimeSince: current.startedAt,
    startedAt: eventStart, eventOnsetAt: eventStart, eventDetectedAt, stressPeakAt, closedAt, interval: config.interval, universeSize: assets.length,
    medianDrawdownPct: median(drawdowns), medianRecoveryPct,
    severeCrashCount: assets.filter((asset) => ['SEVERE', 'EXTREME'].includes(asset.crash.severity)).length,
    newHighCount: assets.filter((asset) => asset.recovery.state === 'NEW_HIGH').length,
    recoveryP25Pct: percentile(recoveries, 0.25), recoveryP75Pct: percentile(recoveries, 0.75),
    phases,
  }
}

// Bounds are [lower, upper). Open ends are null because JSON cannot carry Infinity.
function distribution(values: number[], definitions: { key: string; lower: number | null; upper: number | null; severity?: CrashSeverity }[]): Distribution {
  const buckets = definitions.map((definition) => {
    const count = values.filter((value) => (definition.lower === null || value >= definition.lower) && (definition.upper === null || value < definition.upper)).length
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
    if (!members.length) return { sector, count: 0, leaderCount: 0, medianRecoveryPct: null,
      aboveEma200Pct: null, medianAlphaPct: null, trend: null }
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

export function buildOverview(event: MarketEvent, assets: RecoveryAsset[], details: Map<string, SymbolDetail>, timeline = recoveryHistory(assets, details, event.startedAt, event.eventDetectedAt, resolveModelConfig({})).timeline): OverviewSnapshot {
  const n = assets.length
  const mildFloor = assets.some(asset => Math.abs(asset.crash.drawdownPct) < 15) ? 0 : 15
  const metrics: BreadthMetric[] = [
    breadthMetric('ABOVE_EMA200', 'Above EMA200', assets.filter((asset) => asset.trend.aboveEma200).length, n),
    breadthMetric('ABOVE_EMA20', 'Above EMA20', assets.filter((asset) => asset.trend.aboveEma20).length, n),
    breadthMetric('RECOVERY_GT_50', 'Recovery > 50%', assets.filter((asset) => asset.recovery.recoveryPct > 50).length, n),
    breadthMetric('RECOVERY_GT_80', 'Recovery > 80%', assets.filter((asset) => asset.recovery.recoveryPct > 80).length, n),
    breadthMetric('NEW_HIGH', 'New high', assets.filter((asset) => asset.recovery.state === 'NEW_HIGH').length, n),
    breadthMetric('BELOW_CRASH_MIDPOINT', 'Below crash midpoint', assets.filter((asset) => asset.recovery.recoveryPct < 50).length, n, true),
  ]
  return {
    event, breadth: { eventId: event.id, metrics, timeline },
    recoveryDistribution: distribution(assets.map((asset) => asset.recovery.recoveryPct), [
      { key: '<20%', lower: null, upper: 20 }, { key: '20-50%', lower: 20, upper: 50 },
      { key: '50-80%', lower: 50, upper: 80 }, { key: '80-100%', lower: 80, upper: 100 }, { key: '≥100%', lower: 100, upper: null },
    ]),
    crashDistribution: distribution(assets.map((asset) => Math.abs(asset.crash.drawdownPct)), [
      { key: `${mildFloor}-20%`, lower: mildFloor, upper: 20, severity: 'MILD' }, { key: '20-30%', lower: 20, upper: 30, severity: 'CRASH' },
      { key: '30-50%', lower: 30, upper: 50, severity: 'SEVERE' }, { key: '≥50%', lower: 50, upper: null, severity: 'EXTREME' },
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
      medianRecoveryPct: filtered.length ? median(filtered.map((asset) => asset.recovery.recoveryPct)) : null,
      medianAlphaPct: filtered.length ? median(filtered.map((asset) => asset.relative.deleveragingAlphaPct)) : null,
      aboveEma200Count: filtered.filter((asset) => asset.trend.aboveEma200).length,
      newHighCount: filtered.filter((asset) => asset.recovery.state === 'NEW_HIGH').length,
    },
  }
}

const QUADRANTS: Quadrant[] = [
  'HIGH_RECOVERY_1H_ABOVE', 'HIGH_RECOVERY_1H_BELOW', 'LOW_RECOVERY_1H_ABOVE', 'LOW_RECOVERY_1H_BELOW', 'NEUTRAL', 'UNAVAILABLE',
]

function quadrantFor(x: number, y: number | null): Quadrant {
  if (y === null) return 'UNAVAILABLE'
  if (x === 50 || y === 0) return 'NEUTRAL'
  if (x > 50) return y > 0 ? 'HIGH_RECOVERY_1H_ABOVE' : 'HIGH_RECOVERY_1H_BELOW'
  return y > 0 ? 'LOW_RECOVERY_1H_ABOVE' : 'LOW_RECOVERY_1H_BELOW'
}

/** Both axes are relative to the whole event. Filtering `assets` never moves a point. */
export function buildMarketMap(assets: RecoveryAsset[]) {
  const points: MarketMapPoint[] = assets.map((asset) => {
    const x = asset.recovery.recoveryPercentile, y = asset.relative.momentum1hVsEventPct ?? null
    return {
      symbol: asset.symbol, base: asset.base, sector: asset.sector, x, y, size: asset.quoteVolume24h,
      emaState: asset.trend.state, recoveryPct: asset.recovery.recoveryPct, quadrant: quadrantFor(x, y),
    }
  })
  const quadrants: QuadrantAggregate[] = QUADRANTS.map((quadrant) => {
    const members = points.filter((point) => point.quadrant === quadrant)
    const moves = members.flatMap((point) => point.y === null ? [] : [point.y])
    return {
      quadrant, count: members.length,
      medianRecoveryPct: members.length ? median(members.map((point) => point.recoveryPct)) : null,
      medianMomentumPct: moves.length ? median(moves) : null,
    }
  })
  return { points, quadrants }
}

export type { EmaState, RecoveryState }
