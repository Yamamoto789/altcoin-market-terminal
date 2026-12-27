import { unpackCandles } from './candleTransfer.ts'
import { parentPort, workerData } from 'node:worker_threads'
import type { RecoveryModelConfig } from '../config/model.ts'
import { analyzeRecoveryUniverse, NoActiveEventError, type AnalysisInput } from '../domain/analysis.ts'
import { buildEvent, buildMarketMap, buildOverview } from '../domain/aggregates.ts'
import { buildAlwaysOnMarketSnapshot } from '../domain/marketState.ts'

function compute(input: AnalysisInput, config: RecoveryModelConfig) {
  const market = buildAlwaysOnMarketSnapshot(input, config)
  const stress = market.status.stress.candidate
  if (!market.symbols.length || !stress?.sufficientCoverage || stress.knownAt !== market.computedAt) {
    return { market, kind: 'unavailable' as const }
  }
  try {
    const analysis = analyzeRecoveryUniverse(input, config)
    const { details, ...summary } = analysis
    if (!analysis.assets.length) return { market, kind: 'pending' as const, analysis: summary }
    const event = buildEvent(analysis.eventStart, analysis.stressPeakAt, analysis.assets, analysis.details, config, analysis.eventDetectedAt)
    return {
      market, kind: 'event' as const, analysis: summary, event,
      // Serialize each chart once here, then reuse the JSON for SQLite.
      details: new Map([...details].map(([symbol, detail]) => [symbol, JSON.stringify(detail)])),
      overview: buildOverview(event, analysis.assets, analysis.details),
      marketMap: buildMarketMap(analysis.assets),
    }
  } catch (error) {
    if (!(error instanceof NoActiveEventError)) throw error
    return { market, kind: 'none' as const, worst: error.worstCandidate }
  }
}

export type WorkerResult = ReturnType<typeof compute>
const buffers: Map<string, ArrayBuffer> = workerData.input.candles
const candles = new Map([...buffers].map(([symbol, buffer]) => [symbol, unpackCandles(buffer)]))
parentPort!.postMessage(compute({ ...workerData.input, candles }, workerData.config))
