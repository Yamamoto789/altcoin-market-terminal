import type { OverviewSnapshot, RecoveryAsset, RotationPage } from '../../handoff/types.ts'
import { median } from '../domain/statistics.ts'
import { buildMarketMap } from '../domain/aggregates.ts'

// Keep the original v1 response shapes for existing integrations. The terminal
// requests view=2 explicitly. Never use legacy placeholders as model inputs.
export type ViewQuery = { view?: string }

export function rotationView(page: RotationPage, {view}: ViewQuery) {
  if (view === '2' || page.matched) return page
  return { ...page, summary: { ...page.summary, medianRecoveryPct: 0, medianAlphaPct: 0 } }
}

export function overviewView(snapshot: OverviewSnapshot, {view}: ViewQuery) {
  if (view === '2') return snapshot
  return {
    ...snapshot,
    sectors: snapshot.sectors.map(s => s.count ? s : {...s, medianRecoveryPct: 0, medianAlphaPct: 0, aboveEma200Pct: 0, trend: 'IN_LINE'}),
    breadth: { ...snapshot.breadth, timeline: snapshot.breadth.timeline.flatMap(p => p.regime === null ? [] : [{
      ...p, aboveEma20Pct: p.aboveEma20Pct ?? 0, aboveEma200Pct: p.aboveEma200Pct ?? 0,
    }]) },
  }
}

export function mapView(assets: RecoveryAsset[], {view}: ViewQuery) {
  if (view === '2') return buildMarketMap(assets)
  const points = assets.map(a => {
    const x = a.recovery.recoveryPercentile, y = a.relative.deleveragingAlphaPct
    const quadrant = x >= 50 ? (y >= 0 ? 'LEADER' : 'MARKET_BETA') : (y >= 0 ? 'EARLY_TURN' : 'LAGGARD')
    return {symbol:a.symbol, base:a.base, sector:a.sector, x, y, size:a.quoteVolume24h ?? 0,
      emaState:a.trend.state, recoveryPct:a.recovery.recoveryPct, quadrant}
  })
  const quadrants = ['LEADER','MARKET_BETA','EARLY_TURN','LAGGARD'].map(quadrant => {
    const members = points.filter(point => point.quadrant === quadrant)
    return {quadrant, count:members.length, medianRecoveryPct:median(members.map(p => p.recoveryPct)), medianAlphaPct:median(members.map(p => p.y))}
  })
  return {points, quadrants}
}
