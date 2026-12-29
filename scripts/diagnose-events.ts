import { BinanceClient } from '../server/binance/client.ts'
import { modelConfig } from '../server/config/model.ts'
import { detectEventEpisodes, marketStressDiagnostics, recordCooldownStress } from '../server/domain/eventDetector.ts'
import { parseArgs, researchUniverse, timestampArg, toCsv, writeResearchOutput } from '../server/research/cli.ts'
import { ResearchHistoryLoader } from '../server/research/historyLoader.ts'

const args = parseArgs()
const now = Date.now()
const to = timestampArg(args.get('to'), now)
const from = timestampArg(args.get('from'), to - 30 * 24 * 3_600_000)
const format = args.get('format') ?? 'csv'
if (!['csv', 'json'].includes(format)) throw new Error('--format must be json or csv')
const topArg = args.get('top')
const top = topArg ? Number(topArg) : null
const client = new BinanceClient({ timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit })
const universe = await researchUniverse(client, top)
const historyFrom = from - modelConfig.eventDrawdownWindowHours * 3_600_000
const history = await new ResearchHistoryLoader(client, undefined, modelConfig.requestConcurrency).loadUniverse(
  universe.requested.map((instrument) => instrument.symbol), historyFrom, to,
)
const rankingSeries = new Map(universe.selected.flatMap((instrument) => {
  const candles = history.candles.get(instrument.symbol)
  return candles ? [[instrument.symbol, candles] as const] : []
}))
const diagnostics = marketStressDiagnostics(
  rankingSeries,
  Math.round(modelConfig.eventDrawdownWindowHours * 60 / 15),
  modelConfig.eventStress,
  modelConfig.eventMinCoveragePct,
  universe.selected.length,
  modelConfig.intervalMs,
).filter((diagnostic) => diagnostic.timestamp >= from && diagnostic.timestamp <= to)
const episodes = detectEventEpisodes(diagnostics, modelConfig.eventStressExitBars, modelConfig.eventOnset, modelConfig.eventCooldownBars)
const cooldownStress = recordCooldownStress(diagnostics, episodes, modelConfig.eventStressExitBars, modelConfig.eventCooldownBars)
const startSet = new Map(episodes.map((episode, index) => [episode.eventOnsetAt, index + 1]))
const detectionSet = new Map(episodes.map((episode, index) => [episode.eventDetectedAt, index + 1]))
const peakSet = new Map(episodes.map((episode, index) => [episode.stressPeakAt, index + 1]))
const rows = diagnostics.map((diagnostic) => ({
  timestamp: new Date(diagnostic.barOpenAt).toISOString(), timestampMs: diagnostic.barOpenAt,
  barOpenAt: diagnostic.barOpenAt, barCloseAt: diagnostic.barCloseAt, knownAt: diagnostic.knownAt,
  medianDD: diagnostic.medianDrawdownPct, p25DD: diagnostic.drawdownP25Pct, p10DD: diagnostic.drawdownP10Pct,
  breadth10: diagnostic.breadthDown10Pct, breadth15: diagnostic.breadthDown15Pct,
  breadth20: diagnostic.breadthDown20Pct, breadth30: diagnostic.breadthDown30Pct,
  dispersion: diagnostic.crossSectionDispersion, eligibleSymbols: diagnostic.eligibleSymbols,
  totalSymbols: diagnostic.totalSymbols, coverage: diagnostic.coveragePct,
  sufficientCoverage: diagnostic.sufficientCoverage, conditionsMet: diagnostic.conditionsMet,
  stressActive: diagnostic.stressActive, episodeOnset: startSet.get(diagnostic.barOpenAt) ?? '',
  eventDetected: detectionSet.get(diagnostic.knownAt) ?? '', stressPeak: peakSet.get(diagnostic.knownAt) ?? '',
}))
const csv = toCsv(rows)
await writeResearchOutput('event-diagnostics.csv', csv)
const payload = {
  configuration: { from, to, top, stress: modelConfig.eventStress, eventMinCoveragePct: modelConfig.eventMinCoveragePct, eventStressExitBars: modelConfig.eventStressExitBars },
  coverage: { totalUniverse: universe.totalUniverse, selectedUniverse: universe.selected.length, loadedSymbols: history.candles.size, failures: [...history.failures], requests: history.requests, cacheHits: history.cacheHits },
  episodes: episodes.map((episode) => ({ ...episode, eventOnsetAtIso: new Date(episode.eventOnsetAt).toISOString(), eventDetectedAtIso: new Date(episode.eventDetectedAt).toISOString(), stressPeakAtIso: new Date(episode.stressPeakAt).toISOString() })),
  cooldownStress,
  diagnostics: rows,
}
if (format === 'json') {
  await writeResearchOutput('event-diagnostics.json', `${JSON.stringify(payload, null, 2)}\n`)
  console.log(JSON.stringify(payload, null, 2))
} else console.log(csv)
console.error(JSON.stringify({ episodes: payload.episodes, cooldownStress, coverage: payload.coverage }, null, 2))
