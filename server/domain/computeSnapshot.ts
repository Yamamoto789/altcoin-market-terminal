import { typescriptMath, type MarketMath } from '../compute/marketMath.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { analyzeRecoveryUniverse, materializeChart, NoActiveEventError, type AnalysisInput } from './analysis.ts'
import { buildEvent, buildMarketMap, buildOverview } from './aggregates.ts'
import { buildAlwaysOnMarketSnapshot } from './marketState.ts'

export function computeSnapshot(
  input: AnalysisInput, config: RecoveryModelConfig,
  encode: (json: string) => string = json => json, math: MarketMath = typescriptMath,
) {
  const market = buildAlwaysOnMarketSnapshot(input, config, math)
  const stress = market.status.stress.candidate
  if (!market.symbols.length || !stress?.sufficientCoverage || stress.knownAt !== market.computedAt) {
    return { market, kind: 'unavailable' as const }
  }
  try {
    const analysis = analyzeRecoveryUniverse(input, config, true, math)
    const { details, ...summary } = analysis
    if (!analysis.assets.length) return { market, kind: 'pending' as const, analysis: summary }
    const event = buildEvent(analysis.eventStart, analysis.stressPeakAt, analysis.assets, analysis.details, config, analysis.eventDetectedAt)
    const overview = buildOverview(event, analysis.assets, details)
    const encoded = new Map<string, string>()
    for (const [symbol, detail] of details) {
      materializeChart(detail)
      encoded.set(symbol, encode(JSON.stringify(detail)))
      details.delete(symbol)
    }
    return {
      market, kind: 'event' as const, analysis: summary, event,
      details: encoded, overview,
      marketMap: buildMarketMap(analysis.assets),
    }
  } catch (error) {
    if (!(error instanceof NoActiveEventError)) throw error
    return { market, kind: 'none' as const, worst: error.worstCandidate }
  }
}
