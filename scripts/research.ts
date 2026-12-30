import { replayEngine } from '../server/research/replayEngine.ts'
import { BinanceClient } from '../server/binance/client.ts'
import { modelConfig } from '../server/config/model.ts'
import { parseArgs, numberList, researchUniverse, timestampArg, toCsv, writeResearchOutput } from '../server/research/cli.ts'
import { buildHistoricalUniverse, type HistoricalUniverseConfig } from '../server/research/historicalUniverse.ts'
import { auditCandleSeries, ResearchHistoryLoader } from '../server/research/historyLoader.ts'
import { cooldownStressRows, detectHistoricalEvents, historicalCooldownStress, runMultiEventValidation, type MultiEventResearchConfig } from '../server/research/researchPipeline.ts'

const mode = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'validate'
const args = parseArgs(process.argv.slice(mode === process.argv[2] ? 3 : 2))
const now = Date.now()
const to = timestampArg(args.get('to'), now)
const from = timestampArg(args.get('from'), to - 90 * 86_400_000)
const universeText = (args.get('universe') ?? '100').toUpperCase()
const universeSize = universeText === 'ALL' || universeText === 'ALL_ELIGIBLE' ? null : Number(universeText)
if (universeSize !== null && (!Number.isInteger(universeSize) || universeSize <= 0)) throw new Error('--universe must be a positive integer or ALL_ELIGIBLE')
const liquidityLookbackDays = Number(args.get('liquidity-days') ?? 7)
const evaluationHours = numberList(args.get('evaluation-hours'), [2, 4, 6, 12, 24])
const forwardHours = numberList(args.get('forward-hours'), [6, 12, 24, 48])
const stressProfile = (args.get('stress-profile') ?? 'HISTORICAL_BREADTH').toUpperCase()
const eventStress = stressProfile === 'PHASE2_LIVE' ? modelConfig.eventStress : {
  medianDrawdownPct: -8, breadthDown10Pct: 25, breadthDown15Pct: 8, breadthDown20Pct: 4, minimumConditions: 2, requireBroadCondition: true,
}
const cooldownBars = Number(args.get('cooldown-bars') ?? 96)
if (!['HISTORICAL_BREADTH', 'PHASE2_LIVE'].includes(stressProfile)) throw new Error('--stress-profile must be HISTORICAL_BREADTH or PHASE2_LIVE')
const research: MultiEventResearchConfig = { from, to, universeSize, liquidityLookbackDays, evaluationHours, forwardHours, stressProfile, eventStress, cooldownBars }
const replay = mode === 'download' ? undefined : replayEngine(undefined, args.has('workers') ? Number(args.get('workers')) : undefined)
const client = new BinanceClient({ timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit })
const universe = await researchUniverse(client, null)
const prehistoryMs = Math.max(liquidityLookbackDays * 86_400_000, modelConfig.preCrashLookbackHours * 3_600_000, 200 * modelConfig.intervalMs)
const maximumPostEventMs = (Math.max(...evaluationHours) + Math.max(...forwardHours)) * 3_600_000
const loadFrom = from - prehistoryMs
const loadTo = mode === 'validate' ? Math.min(now, to + maximumPostEventMs) : to
const loader = new ResearchHistoryLoader(client, undefined, Math.min(4, modelConfig.requestConcurrency))
if (mode === 'download') {
  const extension = await loader.extendUniverse(universe.requested.map((instrument) => instrument.symbol), loadFrom, loadTo)
  await writeResearchOutput('multi-event/cache-audit.csv', toCsv(extension.audits))
  console.log(JSON.stringify({ mode, from: loadFrom, to: loadTo, symbols: universe.requested.length, loaded: extension.audits.length, failures: [...extension.failures], requests: extension.requests, cacheHits: extension.cacheHits, invalidSeries: extension.audits.filter((row) => !row.valid) }, null, 2))
} else {
  const history = await loader.loadUniverse(universe.requested.map((instrument) => instrument.symbol), loadFrom, loadTo)
  const audit = [...history.candles].map(([symbol, candles]) => auditCandleSeries(symbol, candles, modelConfig.intervalMs))
  await writeResearchOutput('multi-event/cache-audit.csv', toCsv(audit))
  if (mode === 'events') {
  const detection = detectHistoricalEvents({ replay, instruments: universe.selected, candles: history.candles, model: modelConfig, research })
  const universeConfig: HistoricalUniverseConfig = { universeSize, liquidityLookbackDays, preCrashLookbackHours: modelConfig.preCrashLookbackHours, emaWarmupBars: 200, intervalMs: modelConfig.intervalMs }
  const events = detection.episodes.map((episode) => {
    const eventId = `EVT-${episode.eventDetectedAt}`
    const historical = buildHistoricalUniverse({ eventId, knownAt: episode.eventOnsetAt - 1, instruments: universe.selected, candles: history.candles, config: universeConfig })
    return { eventId, eventOnsetAt: episode.eventOnsetAt, eventDetectedAt: episode.eventDetectedAt, stressPeakAt: episode.stressPeakAt, recoveredAt: episode.recoveredAt, universeSize: historical.selected.length }
  })
  const cooldownStress = historicalCooldownStress(detection, modelConfig, cooldownBars)
  await writeResearchOutput('multi-event/events.csv', toCsv(events))
  await writeResearchOutput('multi-event/cooldown-stress.csv', toCsv(cooldownStressRows(cooldownStress)))
  console.log(JSON.stringify({ mode, engine: replay?.engine, featureThreads: replay?.parallelism, history: { from: loadFrom, to: loadTo, requests: history.requests, cacheHits: history.cacheHits, failures: [...history.failures] }, events, cooldownStress }, null, 2))
  } else if (mode === 'validate') {
  const result = await runMultiEventValidation({ replay, instruments: universe.selected, candles: history.candles, model: modelConfig, research })
  console.log(JSON.stringify({ mode, engine: replay?.engine, featureThreads: replay?.parallelism, history: { from: loadFrom, to: loadTo, symbols: history.candles.size, requests: history.requests, cacheHits: history.cacheHits, failures: [...history.failures], invalidSeries: audit.filter((row) => !row.valid).length }, eventsDetected: result.summary.eventsDetected, eventsUsable: result.summary.eventsUsable, cooldownStress: result.summary.cooldownStress, observations: result.observations.length }, null, 2))
  } else throw new Error(`Unknown research mode: ${mode}`)
}
