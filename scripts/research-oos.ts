import { analysisVersions } from '../server/version.ts'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { BinanceClient } from '../server/binance/client.ts'
import { modelConfig } from '../server/config/model.ts'
import { detectEventEpisodes } from '../server/domain/eventDetector.ts'
import { median } from '../server/domain/statistics.ts'
import { parseArgs, researchUniverse, reserveReplayOutput, timestampArg, toCsv, writeResearchOutput } from '../server/research/cli.ts'
import { readFrozenSpec, assertOosSeparation } from '../server/research/frozenSpec.ts'
import { DataVisionHistoryLoader, fetchHistoricalContractManifest, historicalInstruments, writeHistoricalContractManifest } from '../server/research/historicalContracts.ts'
import { auditCandleSeries, ResearchHistoryLoader } from '../server/research/historyLoader.ts'
import { compareUniverseSelections, eventDetectorMetrics, exactTwoSidedSignTest, factorCell, primaryReplicationDecision, sampleSizeClassification, sourceTreeHash } from '../server/research/oosValidation.ts'
import { buildHistoricalFeatureMatrix, historicalMarketStressDiagnosticsForUniverseSizes, type HistoricalUniverseConfig } from '../server/research/historicalUniverse.ts'
import { readDevelopmentReports, replayCacheInventory } from '../server/research/replayInputs.ts'
import { runMultiEventValidation, type MultiEventResearchConfig } from '../server/research/researchPipeline.ts'

const args = parseArgs(process.argv.slice(2))
const root = path.resolve('.')
const specFile = path.resolve(args.get('spec') ?? 'research/specs/frozen-v1.json')
const spec = await readFrozenSpec(specFile)
const from = timestampArg(args.get('from'), Date.parse(spec.oosPeriod.from))
const to = timestampArg(args.get('to'), Date.parse(spec.oosPeriod.to))
if (from > to) throw new Error('Invalid replay date range')
const development = { from: Date.parse(spec.developmentPeriod.from), to: Date.parse(spec.developmentPeriod.to) }
assertOosSeparation(development, { from, to }, args.get('allow-overlap') === 'true')
const { developmentSummary, developmentEvents, developmentDiagnostics, developmentInteractions } = await readDevelopmentReports(development)
if (args.has('preflight')) {
  const caches = await replayCacheInventory()
  console.log(JSON.stringify({
    mode: 'PREFLIGHT_ONLY', specId: spec.specId, developmentReports: 'VALIDATED',
    events: developmentEvents.length, diagnostics: developmentDiagnostics.length, interactions: developmentInteractions.length,
    caches, candleCoverage: caches.every(cache => cache.files === 0) ? 'NO_LOCAL_CANDLE_FILES' : 'NOT_VERIFIED',
    liveAccessRequiredForReplay: true,
  }, null, 2))
  process.exit(0)
}
const outputPrefix = await reserveReplayOutput(args.get('run-id'))
const runIdentity = { ...analysisVersions, runType: 'DIAGNOSTIC_REPLAY', outputPrefix, sourceHashScope: 'RESEARCH_TYPESCRIPT_AND_MANIFESTS_V1' }
const oosRunStartedAt = new Date().toISOString()
const sourceHash = await sourceTreeHash(root)
const specText = await readFile(specFile, 'utf8')
await Promise.all([
  writeResearchOutput(`${outputPrefix}frozen-spec.json`, specText),
  writeResearchOutput(`${outputPrefix}run-start.json`, `${JSON.stringify({ ...runIdentity, specId: spec.specId, specHash: spec.specHash, specCreatedAt: spec.createdAt, oosRunStartedAt, from, to, sourceTreeHash: sourceHash }, null, 2)}\n`),
])

const client = new BinanceClient({ timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit })
const current = await researchUniverse(client, null)
const exchangeInfo = await client.exchangeInfo()
const currentlyDiscoverable = new Set(exchangeInfo.symbols.map((instrument) => instrument.symbol))
const apiLoadedSymbols = new Set(current.requested.map((instrument) => instrument.symbol))
const sourceRetrievedAt = new Date().toISOString()
const manifest = await fetchHistoricalContractManifest(currentlyDiscoverable, sourceRetrievedAt)
await writeHistoricalContractManifest(path.resolve('research/cache/contracts/historical-contracts.json'), manifest)

const historical = historicalInstruments(manifest)
const instruments = [...new Map([...historical, ...current.requested].map((instrument) => [instrument.symbol, instrument])).values()]
const prehistoryMs = Math.max(spec.universe.liquidityLookbackDays * 86_400_000, modelConfig.preCrashLookbackHours * 3_600_000, 200 * modelConfig.intervalMs)
// The historical holdout ends immediately before development. Censor incomplete outcomes at its last close.
const loadFrom = from - prehistoryMs, loadTo = to

const apiLoader = new ResearchHistoryLoader(client, undefined, Math.min(4, modelConfig.requestConcurrency))
const apiHistory = await apiLoader.loadUniverse(current.requested.map((instrument) => instrument.symbol), loadFrom, loadTo)
const archiveSupplement = manifest.records.filter((record) => !apiLoadedSymbols.has(record.symbol))
const archiveHistory = await new DataVisionHistoryLoader(undefined, 4).load(archiveSupplement, loadFrom, loadTo)
const candles = new Map(apiHistory.candles)
for (const [symbol, series] of archiveHistory.candles) candles.set(symbol, series)
const audits = [...candles].map(([symbol, series]) => auditCandleSeries(symbol, series, modelConfig.intervalMs))
await writeResearchOutput(`${outputPrefix}cache-audit.csv`, toCsv(audits))

const eventStress = {
  medianDrawdownPct: -8, breadthDown10Pct: 25, breadthDown15Pct: 8, breadthDown20Pct: 4,
  minimumConditions: 2, requireBroadCondition: true,
}
const baseResearch: MultiEventResearchConfig = {
  from, to, universeSize: 100, liquidityLookbackDays: 7,
  evaluationHours: [...spec.evaluationHorizons], forwardHours: [...spec.forwardHorizons],
  stressProfile: 'HISTORICAL_BREADTH', eventStress, cooldownBars: 96, universeTimingMode: 'PRE_ONSET',
}
const historicalCoverage = {
  status: 'OFFICIAL_ARCHIVE_AUGMENTED', officialArchiveContracts: manifest.records.length,
  currentlyDiscoverableContracts: currentlyDiscoverable.size,
  apiLoadedContracts: current.requested.length,
  archiveSupplementContracts: archiveSupplement.length,
  historicalDelistedContracts: manifest.records.filter((record) => !record.currentlyDiscoverable).length,
  archiveSupplementContractsWithOosCandles: archiveHistory.candles.size,
  representedCandleSeries: candles.size,
  apiFailures: [...apiHistory.failures], archiveFailures: [...archiveHistory.failures],
  timestampPrecision: 'ARCHIVE_MONTH_BOUND', source: manifest.source, sourceRetrievedAt,
}
const detectionUniverse: HistoricalUniverseConfig = {
  universeSize: 100, liquidityLookbackDays: baseResearch.liquidityLookbackDays,
  preCrashLookbackHours: modelConfig.preCrashLookbackHours, emaWarmupBars: 200, intervalMs: modelConfig.intervalMs,
}
const detectionMatrix = buildHistoricalFeatureMatrix({
  instruments, candles, universe: detectionUniverse,
  windowBars: Math.round(modelConfig.eventDrawdownWindowHours * 3_600_000 / modelConfig.intervalMs),
})
const diagnosticSets = historicalMarketStressDiagnosticsForUniverseSizes({
  matrix: detectionMatrix, from, to,
  universeSizes: [
    { key: 'TOP_50', size: 50 }, { key: 'TOP_100', size: 100 },
    { key: 'TOP_200', size: 200 }, { key: 'ALL_ELIGIBLE', size: null },
  ],
  stress: eventStress, minCoveragePct: modelConfig.eventMinCoveragePct,
})
const detectionFor = (key: 'TOP_50' | 'TOP_100' | 'TOP_200' | 'ALL_ELIGIBLE') => {
  const diagnostics = diagnosticSets.get(key)!.diagnostics
  return {
    diagnostics,
    episodes: detectEventEpisodes(diagnostics, modelConfig.eventStressExitBars, modelConfig.eventOnset, baseResearch.cooldownBars),
  }
}
const primaryDetection = detectionFor('TOP_100')
const primary = await runMultiEventValidation({
  instruments, candles, model: modelConfig, research: baseResearch, outputPrefix,
  detection: primaryDetection,
  summaryMetadata: {
    ...runIdentity, specId: spec.specId, specHash: spec.specHash, specCreatedAt: spec.createdAt, oosRunStartedAt,
    developmentFrom: development.from, developmentTo: development.to, oosFrom: from, oosTo: to,
    sourceRetrievedAt, sourceTreeHash: sourceHash, historicalContractCoverage: historicalCoverage,
  },
})

const h1Rows = primary.factorRows.filter((row) => row.factorKey === 'recoverySlope2h' && row.evaluationHours === 4
  && row.forwardHours === 12 && row.target === 'forwardVsBtcPct')
const h1Aggregate = factorCell(primary.factorAggregate, 'recoverySlope2h')
const positiveH1 = h1Rows.filter((row) => (row.orientedSpearman ?? 0) > 0).length
const negativeH1 = h1Rows.filter((row) => (row.orientedSpearman ?? 0) < 0).length
const positiveH1Spread = h1Rows.filter((row) => (row.medianSpread ?? 0) > 0).length
const h1Decision = primaryReplicationDecision({
  usableEvents: h1Aggregate?.eventCount ?? 0, medianIC: h1Aggregate?.medianEventIC ?? null,
  positiveIC: positiveH1, negativeIC: negativeH1, medianSpread: h1Aggregate?.medianTopBottomSpread ?? null,
  positiveSpread: positiveH1Spread,
})
const primaryHypothesisRows = [
  ...h1Rows.map((row) => ({ scope: 'EVENT', ...row })),
  ...(h1Aggregate ? [{ scope: 'EVENT_EQUAL', ...h1Aggregate, replicationDecision: h1Decision }] : []),
]
await writeResearchOutput(`${outputPrefix}primary-hypothesis.csv`, toCsv(primaryHypothesisRows))

const h2Rows = primary.interactions.filter((row) => row.hypothesis === 'B_RETENTION_AND_EMA_HOLD'
  && row.evaluationHours === 4 && row.forwardHours === 12)
await writeResearchOutput(`${outputPrefix}secondary-hypothesis.csv`, toCsv(h2Rows))

const sensitivityRuns: { label: string; size: number | null; result: Awaited<ReturnType<typeof runMultiEventValidation>> }[] = []
for (const [label, size] of [['TOP_50', 50], ['TOP_200', 200], ['ALL_ELIGIBLE', null]] as const) {
  const result = await runMultiEventValidation({
    instruments, candles, model: modelConfig, research: { ...baseResearch, universeSize: size },
    detection: detectionFor(label), writeOutputs: false,
  })
  sensitivityRuns.push({ label, size, result })
}
const universeSensitivity = [{ label: 'TOP_100_PRIMARY', size: 100, result: primary }, ...sensitivityRuns].map(({ label, size, result }) => {
  const h1 = factorCell(result.factorAggregate, 'recoverySlope2h')
  const nearestPrimary = result.events.map((event) => primary.events.length
    ? Math.min(...primary.events.map((item) => Math.abs(item.detectedAt - event.detectedAt))) / 3_600_000 : null)
  return {
    universe: label, requestedSize: size ?? 'ALL_ELIGIBLE', eventsDetected: result.summary.eventsDetected,
    eventsUsable: result.summary.eventsUsable, eventIds: result.events.map((event) => event.eventId).join('|'),
    medianNearestPrimaryEventHours: primary.events.length && nearestPrimary.length ? median(nearestPrimary.filter((value): value is number => value !== null)) : null,
    h1EventCount: h1?.eventCount ?? 0, h1MedianEventIC: h1?.medianEventIC ?? null,
    h1MedianTopBottomSpread: h1?.medianTopBottomSpread ?? null,
  }
})
await writeResearchOutput(`${outputPrefix}universe-sensitivity.csv`, toCsv(universeSensitivity))

const preDetection = await runMultiEventValidation({
  instruments, candles, model: modelConfig, research: { ...baseResearch, universeTimingMode: 'PRE_DETECTION' }, writeOutputs: false,
  detection: primaryDetection,
})
const timingComparison = compareUniverseSelections(primary.universeRows, preDetection.universeRows)
const primaryTimingH1 = factorCell(primary.factorAggregate, 'recoverySlope2h')
const detectionTimingH1 = factorCell(preDetection.factorAggregate, 'recoverySlope2h')
const timingRows = timingComparison.rows.map((row) => ({
  ...row, primaryMode: 'PRE_ONSET', alternateMode: 'PRE_DETECTION',
  primaryH1MedianEventIC: primaryTimingH1?.medianEventIC ?? null, alternateH1MedianEventIC: detectionTimingH1?.medianEventIC ?? null,
  primaryH1MedianSpread: primaryTimingH1?.medianTopBottomSpread ?? null, alternateH1MedianSpread: detectionTimingH1?.medianTopBottomSpread ?? null,
}))
await writeResearchOutput(`${outputPrefix}universe-timing-sensitivity.csv`, toCsv(timingRows))

const developmentH1 = factorCell(developmentSummary.factorEventEqual, 'recoverySlope2h')
const developmentH2 = developmentInteractions.find((row) => row.scope === 'EVENT_EQUAL' && row.hypothesis === 'B_RETENTION_AND_EMA_HOLD'
  && Number(row.evaluationHours) === 4 && Number(row.forwardHours) === 12)
const developmentEventMetrics = eventDetectorMetrics(
  developmentEvents.map((row) => ({ durationHours: numeric(row.durationHours), detectedMedianDrawdownPct: numeric(row.detectedMedianDrawdownPct) }) as never),
  developmentDiagnostics.map((row) => ({ stressActive: row.stressActive === 'true', medianDrawdownPct: numeric(row.medianDD) ?? 0 })), development.from, development.to,
)
const oosEventMetrics = eventDetectorMetrics(primary.events, primary.diagnostics, from, to)
const controls = ['recoveryPct', 'recoveryRetention', 'recoveryVelocitySinceLow', 't25Hours']
const developmentVsOos = [
  metric('Events', developmentSummary.eventsDetected, primary.summary.eventsDetected),
  metric('Events with any return', developmentSummary.eventsUsable, primary.summary.eventsUsable),
  metric('Events with H1 IC', developmentH1?.eventCount ?? 0, h1Aggregate?.eventCount ?? 0),
  metric('Event frequency/year', developmentEventMetrics.eventsPerYear, oosEventMetrics.eventsPerYear),
  metric('Median event universe', developmentEvents.length ? median(developmentEvents.map((event) => Number(event.universeSize))) : null, primary.events.length ? median(primary.events.map((event) => event.universeSize)) : null),
  metric('H1 median IC', developmentH1?.medianEventIC ?? null, h1Aggregate?.medianEventIC ?? null),
  metric('H1 positive IC events', developmentH1?.positiveEventICPct != null ? developmentH1.positiveEventICPct / 100 * developmentH1.eventCount : null, positiveH1),
  metric('H1 median spread', developmentH1?.medianTopBottomSpread ?? null, h1Aggregate?.medianTopBottomSpread ?? null),
  metric('H2 median spread', numeric(developmentH2?.medianEventSpread), numeric(h2Rows.find((row) => row.scope === 'EVENT_EQUAL')?.medianEventSpread)),
  ...controls.map((key) => metric(`${key} median IC`, factorCell(developmentSummary.factorEventEqual, key)?.medianEventIC ?? null, factorCell(primary.factorAggregate, key)?.medianEventIC ?? null)),
  metric('Taker Buy median IC', factorCell(developmentSummary.factorEventEqual, 'takerBuyRatio')?.medianEventIC ?? null, factorCell(primary.factorAggregate, 'takerBuyRatio')?.medianEventIC ?? null),
]
await writeResearchOutput(`${outputPrefix}development-vs-oos.csv`, toCsv(developmentVsOos))

const usableEvents = h1Aggregate?.eventCount ?? 0
const sampleClassification = sampleSizeClassification(usableEvents)
const finalClassification = sampleClassification === 'INSUFFICIENT_DATA' ? 'INSUFFICIENT_DATA' : 'DIAGNOSTIC_ONLY'
const summary = {
  ...runIdentity, specId: spec.specId, specHash: spec.specHash, specCreatedAt: spec.createdAt, oosRunStartedAt,
  developmentFrom: development.from, developmentTo: development.to, oosFrom: from, oosTo: to,
  sourceRetrievedAt, sourceTreeHash: sourceHash, universeMode: 'PRE_ONSET', eventStressProfile: 'HISTORICAL_BREADTH',
  eventsDetected: primary.summary.eventsDetected, eventsWithAnyReturn: primary.summary.eventsUsable, eventsUsable: usableEvents, sampleClassification,
  primaryH1: {
    factor: 'recoverySlope2h', evaluationHours: 4, forwardHours: 12, target: 'forwardVsBtcPct',
    eventRows: h1Rows, aggregate: h1Aggregate, positiveICEvents: positiveH1, negativeICEvents: negativeH1,
    positiveSpreadEvents: positiveH1Spread, exactSignTestP: usableEvents >= 8 ? exactTwoSidedSignTest(positiveH1, negativeH1) : null,
    replicationDecision: h1Decision,
  },
  secondaryH2: h2Rows, negativeControls: Object.fromEntries(controls.map((key) => [key, factorCell(primary.factorAggregate, key)])),
  eventDetector: { development: developmentEventMetrics, oos: oosEventMetrics },
  cooldownStress: primary.summary.cooldownStress,
  universeSensitivity, universeTimingSensitivity: {
    ...timingComparison, primaryH1: primaryTimingH1, preDetectionH1: detectionTimingH1,
    timingSensitive: timingComparison.medianConstituentOverlapPct !== null && timingComparison.medianConstituentOverlapPct < 90,
  },
  historicalContractCoverage: historicalCoverage,
  limitations: [
    'Diagnostic replay only. Corrected universe, missing-data, path and tie rules differ from the archived Frozen V1 implementation.',
    'Historical contract onboard/delist bounds are inferred from official archive months rather than exact intramonth listing timestamps.',
    'Sector classifications are static and many symbols remain Other.',
    'Event-level inference remains low-power when the frozen detector finds few OOS episodes.',
    'No execution costs, funding, slippage, or portfolio construction are included.',
  ],
  finalClassification,
}
await writeResearchOutput(`${outputPrefix}oos-summary.json`, `${JSON.stringify(summary, null, 2)}\n`)
console.log(JSON.stringify({
  ...runIdentity, specId: spec.specId, specHash: spec.specHash, oosRunStartedAt, eventsDetected: primary.summary.eventsDetected,
  eventsUsable: usableEvents, observations: primary.observations.length, h1: summary.primaryH1, finalClassification,
  history: {
    apiSymbols: apiHistory.candles.size, apiRequests: apiHistory.requests, apiCacheHits: apiHistory.cacheHits,
    archiveSymbols: archiveHistory.candles.size, archiveRequests: archiveHistory.requests, archiveCacheHits: archiveHistory.cacheHits,
    invalidSeries: audits.filter((row) => !row.valid).length,
  },
}, null, 2))

function numeric(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

function metric(name: string, developmentValue: unknown, oosValue: unknown): Record<string, unknown> {
  return { metric: name, development: developmentValue, oos: oosValue }
}
