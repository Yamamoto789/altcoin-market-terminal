import { analysisVersions } from '../server/version.ts'
import { BinanceClient } from '../server/binance/client.ts'
import { modelConfig } from '../server/config/model.ts'
import { detectEventEpisodes, marketStressDiagnostics, recordCooldownStress } from '../server/domain/eventDetector.ts'
import { parseArgs, numberList, researchUniverse, timestampArg, toCsv, writeResearchOutput } from '../server/research/cli.ts'
import { validateFactors } from '../server/research/factorValidation.ts'
import { ResearchHistoryLoader } from '../server/research/historyLoader.ts'

const args = parseArgs()
const now = Date.now()
const evaluationHours = numberList(args.get('evaluation-hours'), [2, 4, 6, 12, 24])
const forwardHours = numberList(args.get('forward-hours'), [6, 12, 24, 48])
const evaluationAnchor = (args.get('evaluation-anchor') ?? 'start') as 'start' | 'peak'
if (!['start', 'peak'].includes(evaluationAnchor)) throw new Error('--evaluation-anchor must be start or peak')
const top = args.get('top') ? Number(args.get('top')) : null
const client = new BinanceClient({ timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit })
const universe = await researchUniverse(client, top)

const suppliedEventStart = args.get('event-start')
const suppliedPeak = args.get('stress-peak')
const diagnosticTo = timestampArg(args.get('to'), now)
const diagnosticFrom = timestampArg(args.get('from'), suppliedEventStart ? timestampArg(suppliedEventStart, now) - 24 * 3_600_000 : diagnosticTo - 30 * 24 * 3_600_000)
const maximumForward = Math.max(...forwardHours)
const maximumEvaluation = Math.max(...evaluationHours)
const loadFrom = diagnosticFrom - modelConfig.preCrashLookbackHours * 3_600_000
const provisionalTo = suppliedEventStart
  ? timestampArg(suppliedEventStart, now) + maximumEvaluation * 3_600_000 + maximumForward * 3_600_000
  : diagnosticTo
const loadTo = Math.min(diagnosticTo, provisionalTo)
const history = await new ResearchHistoryLoader(client, undefined, modelConfig.requestConcurrency).loadUniverse(
  universe.requested.map((instrument) => instrument.symbol), loadFrom, loadTo,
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
).filter((diagnostic) => diagnostic.timestamp >= diagnosticFrom && diagnostic.timestamp <= diagnosticTo)
const episodes = detectEventEpisodes(diagnostics, modelConfig.eventStressExitBars, modelConfig.eventOnset, modelConfig.eventCooldownBars)
const eventStartAt = suppliedEventStart ? timestampArg(suppliedEventStart, 0) : episodes.at(-1)?.startedAt
if (eventStartAt === undefined) throw new Error('No candidate event episode found. Supply --event-start after inspecting npm run diagnose:events.')
const selectedEpisode = episodes.find((episode) => episode.startedAt === eventStartAt)
const stressPeakAt = suppliedPeak ? timestampArg(suppliedPeak, eventStartAt) : selectedEpisode?.stressPeakAt ?? diagnostics.filter((item) => item.timestamp >= eventStartAt).reduce((best, item) => item.medianDrawdownPct < best.medianDrawdownPct ? item : best).knownAt
const eventDetectedAt = selectedEpisode?.eventDetectedAt ?? diagnostics.find((item) => item.barOpenAt >= eventStartAt)?.knownAt ?? eventStartAt

const result = validateFactors({
  instruments: universe.selected,
  candles: history.candles,
  tickers: universe.tickers,
  config: modelConfig,
  options: { eventStartAt, eventOnsetAt: eventStartAt, eventDetectedAt, stressPeakAt, evaluationAnchor, evaluationHours, forwardHours },
  totalUniverse: universe.totalUniverse,
})

const diagnosticRows = diagnostics.map((diagnostic) => ({
  timestamp: new Date(diagnostic.barOpenAt).toISOString(), timestampMs: diagnostic.barOpenAt,
  barOpenAt: diagnostic.barOpenAt, barCloseAt: diagnostic.barCloseAt, knownAt: diagnostic.knownAt,
  medianDD: diagnostic.medianDrawdownPct, p25DD: diagnostic.drawdownP25Pct, p10DD: diagnostic.drawdownP10Pct,
  breadth10: diagnostic.breadthDown10Pct, breadth15: diagnostic.breadthDown15Pct,
  breadth20: diagnostic.breadthDown20Pct, breadth30: diagnostic.breadthDown30Pct,
  dispersion: diagnostic.crossSectionDispersion, eligibleSymbols: diagnostic.eligibleSymbols,
  totalSymbols: diagnostic.totalSymbols, coverage: diagnostic.coveragePct,
  sufficientCoverage: diagnostic.sufficientCoverage, conditionsMet: diagnostic.conditionsMet, stressActive: diagnostic.stressActive,
}))
await Promise.all([
  writeResearchOutput('event-diagnostics.csv', toCsv(diagnosticRows)),
  writeResearchOutput('factor-observations.csv', toCsv(result.observations)),
  writeResearchOutput('factor-summary.csv', toCsv(result.factorSummary)),
  writeResearchOutput('ema-state-summary.csv', toCsv(result.emaStateSummary)),
])

const milestoneSamples = result.factorSummary.filter((row) => ['T25', 'T50', 'T80'].includes(row.factor) && row.target === 'forwardVsBtcPct')
  .map((row) => ({ evaluationHours: row.evaluationHours, forwardHours: row.forwardHours, factor: row.factor, available: row.factorAvailable, outcomeAvailable: row.outcomeAvailable }))
const summary = {
  ...analysisVersions,
  generatedAt: Date.now(),
  configuration: {
    eventStartAt, eventStartAtIso: new Date(eventStartAt).toISOString(), eventDetectedAt, eventDetectedAtIso: new Date(eventDetectedAt).toISOString(),
    stressPeakAt, stressPeakAtIso: new Date(stressPeakAt).toISOString(),
    evaluationAnchor, evaluationHours, forwardHours, top,
    model: modelConfig,
  },
  researchHistory: { from: loadFrom, fromIso: new Date(loadFrom).toISOString(), to: loadTo, toIso: new Date(loadTo).toISOString() },
  universe: { totalUniverse: universe.totalUniverse, selectedUniverse: universe.selected.length, loadedSymbols: history.candles.size, failures: [...history.failures], requests: history.requests, cacheHits: history.cacheHits },
  eventEpisode: selectedEpisode ?? { startedAt: eventStartAt, stressPeakAt },
  cooldownStress: selectedEpisode
    ? recordCooldownStress(diagnostics, [selectedEpisode], modelConfig.eventStressExitBars, modelConfig.eventCooldownBars)[0] : null,
  evaluationCoverage: result.evaluationCoverage,
  milestoneSamples,
  observationRows: result.observations.length,
  factorSummaryRows: result.factorSummary.length,
  emaStateSummaryRows: result.emaStateSummary.length,
}
await writeResearchOutput('event-summary.json', `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify(summary, null, 2))
