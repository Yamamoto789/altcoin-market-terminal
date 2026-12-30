import type { ReplayEngine } from './replayEngine.ts'
import { analysisVersions } from '../version.ts'
import type { BinanceSymbol, MarketCandle } from '../binance/types.ts'
import type { EventStressConfig, RecoveryModelConfig } from '../config/model.ts'
import {
  detectEventEpisodes, recordCooldownStress, type CooldownStatus, type CooldownStressRecord, type EventEpisode, type MarketStressDiagnostic,
} from '../domain/eventDetector.ts'
import { toCsv, writeResearchOutput } from './cli.ts'
import { FACTORS, validateFactors, type EvaluationCoverage, type FactorObservation, type FactorSummary, type EmaStateSummary } from './factorValidation.ts'
import { buildHistoricalUniverse, historicalMarketStressDiagnostics, universeKnownAt, type HistoricalUniverseConfig, type UniverseByEventRow, type UniverseTimingMode } from './historicalUniverse.ts'
import { aggregateEmaEvents, aggregateFactorEvents, interactionTests, milestoneAttainment, retentionBuckets } from './multiEventValidation.ts'

export interface MultiEventResearchConfig {
  from: number
  to: number
  universeSize: number | null
  liquidityLookbackDays: number
  evaluationHours: number[]
  forwardHours: number[]
  stressProfile: string
  eventStress: EventStressConfig
  cooldownBars: number
  universeTimingMode?: UniverseTimingMode
}

export interface ResearchEventRow extends Record<string, unknown> {
  eventId: string
  onsetAt: number
  detectedAt: number
  stressPeakAt: number
  medianStressPeakAt: number
  medianStressPeakValue: number
  tailStressPeakAt: number
  tailStressPeakValue: number
  breadthStressPeakAt: number
  breadthStressPeakValue: number
  recoveredAt: number | null
  durationHours: number | null
  detectedMedianDrawdownPct: number
  detectedP10DrawdownPct: number
  detectedBreadthDown10Pct: number
  detectedBreadthDown20Pct: number
  universeSize: number
  usable: boolean
  /** Descriptive only. The columns above keep their original meaning. */
  cooldownStatus: CooldownStatus
  cooldownStressWaves: number | null
  cooldownStressBars: number | null
  cooldownUnobservedBars: number | null
  cooldownMedianStressPeakAt: number | null
  cooldownMedianStressPeakValue: number | null
}

export interface HistoricalEventDetection {
  diagnostics: MarketStressDiagnostic[]
  episodes: EventEpisode[]
}

const eventIdFor = (episode: Pick<EventEpisode, 'eventDetectedAt'>) => `EVT-${episode.eventDetectedAt}`

/** Uses the same settings as detection. The episodes are read, never changed. */
export function historicalCooldownStress(
  detection: HistoricalEventDetection, model: RecoveryModelConfig, cooldownBars: number,
): CooldownStressRecord[] {
  return recordCooldownStress(detection.diagnostics, detection.episodes, model.eventStressExitBars, cooldownBars)
}

/** One row per wave. An event without one keeps a single row, so "none observed" stays explicit. */
export function cooldownStressRows(records: CooldownStressRecord[]) {
  return records.flatMap((record) => {
    const waves = record.waves.length ? record.waves : [null]
    return waves.map((wave, index) => ({
      eventId: eventIdFor(record), eventDetectedAt: record.eventDetectedAt,
      cooldownStatus: record.status, cooldownStartedAt: record.startedAt, cooldownEndedAt: record.endedAt,
      cooldownObservedBars: record.observedBars, cooldownUnobservedBars: record.unobservedBars,
      wave: wave ? index + 1 : null, waveStartedAt: wave?.startedAt ?? null, waveLastStressAt: wave?.lastStressAt ?? null,
      waveClearedAt: wave?.clearedAt ?? null, waveEndedBy: wave?.endedBy ?? null,
      waveStressBars: wave?.stressBars ?? null, waveUnobservedBars: wave?.unobservedBars ?? null, waveDurationHours: wave?.durationHours ?? null,
      medianStressPeakAt: wave?.medianStressPeak.at ?? null, medianStressPeakValue: wave?.medianStressPeak.value ?? null,
      tailStressPeakAt: wave?.tailStressPeak.at ?? null, tailStressPeakValue: wave?.tailStressPeak.value ?? null,
      breadthStressPeakAt: wave?.breadthStressPeak.at ?? null, breadthStressPeakValue: wave?.breadthStressPeak.value ?? null,
      deeperThanEvent: wave?.deeperThanEvent ?? null,
    }))
  })
}

function cooldownColumns(record: CooldownStressRecord) {
  const started = record.status !== 'NOT_STARTED'
  const peak = record.waves.length
    ? record.waves.map((wave) => wave.medianStressPeak).reduce((worst, item) => item.value < worst.value ? item : worst) : null
  return {
    cooldownStatus: record.status,
    cooldownStressWaves: started ? record.waves.length : null,
    cooldownStressBars: started ? record.waves.reduce((sum, wave) => sum + wave.stressBars, 0) : null,
    cooldownUnobservedBars: started ? record.unobservedBars : null,
    cooldownMedianStressPeakAt: peak?.at ?? null, cooldownMedianStressPeakValue: peak?.value ?? null,
  }
}

function cooldownSummary(records: CooldownStressRecord[], cooldownBars: number, exitConfirmBars: number) {
  const waves = records.flatMap((record) => record.waves)
  return {
    cooldownBars, exitConfirmBars,
    eventsWithCooldown: records.filter((record) => record.status !== 'NOT_STARTED').length,
    eventsWithIncompleteCooldown: records.filter((record) => record.status === 'INCOMPLETE').length,
    eventsWithUnobservedBars: records.filter((record) => record.unobservedBars > 0).length,
    eventsWithStress: records.filter((record) => record.waves.length > 0).length,
    eventsWithDeeperStress: records.filter((record) => record.waves.some((wave) => wave.deeperThanEvent)).length,
    waves: waves.length, stressBars: waves.reduce((sum, wave) => sum + wave.stressBars, 0),
    events: records.map((record) => ({ eventId: eventIdFor(record), ...record })),
  }
}

export function detectHistoricalEvents(input: {
  replay?: ReplayEngine
  instruments: BinanceSymbol[]; candles: Map<string, MarketCandle[]>; model: RecoveryModelConfig; research: MultiEventResearchConfig
}): HistoricalEventDetection {
  const universe: HistoricalUniverseConfig = {
    universeSize: input.research.universeSize, liquidityLookbackDays: input.research.liquidityLookbackDays,
    preCrashLookbackHours: input.model.preCrashLookbackHours, emaWarmupBars: 200, intervalMs: input.model.intervalMs,
  }
  const diagnostics = historicalMarketStressDiagnostics({
    replay: input.replay,
    instruments: input.instruments, candles: input.candles, from: input.research.from, to: input.research.to,
    universe, windowBars: Math.round(input.model.eventDrawdownWindowHours * 3_600_000 / input.model.intervalMs),
    stress: input.research.eventStress, minCoveragePct: input.model.eventMinCoveragePct,
  })
  const episodes = detectEventEpisodes(diagnostics, input.model.eventStressExitBars, input.model.eventOnset, input.research.cooldownBars)
  return { diagnostics, episodes }
}

export async function runMultiEventValidation(input: {
  replay?: ReplayEngine
  instruments: BinanceSymbol[]; candles: Map<string, MarketCandle[]>; model: RecoveryModelConfig; research: MultiEventResearchConfig
  outputPrefix?: string; writeOutputs?: boolean; summaryMetadata?: Record<string, unknown>
  /** Precomputed using the same frozen detector inputs; avoids a repeated full-history scan. */
  detection?: HistoricalEventDetection
}) {
  const detection = input.detection ?? detectHistoricalEvents(input)
  const cooldownRecords = historicalCooldownStress(detection, input.model, input.research.cooldownBars)
  const universeConfig: HistoricalUniverseConfig = {
    universeSize: input.research.universeSize, liquidityLookbackDays: input.research.liquidityLookbackDays,
    preCrashLookbackHours: input.model.preCrashLookbackHours, emaWarmupBars: 200, intervalMs: input.model.intervalMs,
  }
  const observations: FactorObservation[] = [], factorRows: FactorSummary[] = [], emaRows: EmaStateSummary[] = []
  const coverageRows: EvaluationCoverage[] = [], universeRows: UniverseByEventRow[] = [], events: ResearchEventRow[] = []
  for (const [index, episode] of detection.episodes.entries()) {
    const eventId = eventIdFor(episode)
    const universeTimingMode = input.research.universeTimingMode ?? 'PRE_ONSET'
    const universe = buildHistoricalUniverse({
      eventId, knownAt: universeKnownAt(universeTimingMode, episode), instruments: input.instruments, candles: input.candles, config: universeConfig,
    })
    universeRows.push(...universe.rows)
    const validation = validateFactors({
      math: input.replay?.math,
      instruments: universe.selected, candles: input.candles, tickers: new Map(), config: input.model, totalUniverse: universe.selected.length,
      options: {
        eventId, eventStartAt: episode.eventOnsetAt, eventOnsetAt: episode.eventOnsetAt, eventDetectedAt: episode.eventDetectedAt,
        stressPeakAt: episode.stressPeakAt, evaluationAnchor: 'detected', evaluationHours: input.research.evaluationHours,
        forwardHours: input.research.forwardHours,
      },
    })
    observations.push(...validation.observations); factorRows.push(...validation.factorSummary); emaRows.push(...validation.emaStateSummary); coverageRows.push(...validation.evaluationCoverage)
    events.push({
      eventId, onsetAt: episode.eventOnsetAt, detectedAt: episode.eventDetectedAt, stressPeakAt: episode.stressPeakAt,
      medianStressPeakAt: episode.medianStressPeak.at, medianStressPeakValue: episode.medianStressPeak.value,
      tailStressPeakAt: episode.tailStressPeak.at, tailStressPeakValue: episode.tailStressPeak.value,
      breadthStressPeakAt: episode.breadthStressPeak.at, breadthStressPeakValue: episode.breadthStressPeak.value,
      recoveredAt: episode.recoveredAt, durationHours: episode.recoveredAt === null ? null : (episode.recoveredAt - episode.eventDetectedAt) / 3_600_000,
      detectedMedianDrawdownPct: episode.startDiagnostic.medianDrawdownPct, detectedP10DrawdownPct: episode.startDiagnostic.drawdownP10Pct,
      detectedBreadthDown10Pct: episode.startDiagnostic.breadthDown10Pct, detectedBreadthDown20Pct: episode.startDiagnostic.breadthDown20Pct,
      universeSize: universe.selected.length, usable: validation.observations.some((row) => row.forwardReturnPct !== null),
      ...cooldownColumns(cooldownRecords[index]),
    })
  }
  const factorAggregate = aggregateFactorEvents(factorRows), emaAggregate = aggregateEmaEvents(emaRows)
  const retention = retentionBuckets(observations), milestones = milestoneAttainment(observations), interactions = interactionTests(observations)
  const diagnosticRows = detection.diagnostics.map((item) => ({
    barOpenAt: item.barOpenAt, barCloseAt: item.barCloseAt, knownAt: item.knownAt,
    medianDD: item.medianDrawdownPct, p25DD: item.drawdownP25Pct, p10DD: item.drawdownP10Pct,
    breadth10: item.breadthDown10Pct, breadth15: item.breadthDown15Pct, breadth20: item.breadthDown20Pct, breadth30: item.breadthDown30Pct,
    dispersion: item.crossSectionDispersion, eligibleSymbols: item.eligibleSymbols, totalSymbols: item.totalSymbols,
    coverage: item.coveragePct, sufficientCoverage: item.sufficientCoverage, conditionsMet: item.conditionsMet, stressActive: item.stressActive,
  }))
  const prefix = input.outputPrefix ?? 'multi-event/'
  const writeOutputs = input.writeOutputs ?? true
  if (writeOutputs) await Promise.all([
    writeResearchOutput(`${prefix}events.csv`, toCsv(events)), writeResearchOutput(`${prefix}event-stress-diagnostics.csv`, toCsv(diagnosticRows)),
    writeResearchOutput(`${prefix}cooldown-stress.csv`, toCsv(cooldownStressRows(cooldownRecords))),
    writeResearchOutput(`${prefix}universe-by-event.csv`, toCsv(universeRows)), writeResearchOutput(`${prefix}factor-observations.csv`, toCsv(observations)),
    writeResearchOutput(`${prefix}factor-by-event.csv`, toCsv(factorRows)), writeResearchOutput(`${prefix}factor-event-aggregate.csv`, toCsv(factorAggregate)),
    writeResearchOutput(`${prefix}ema-by-event.csv`, toCsv(emaRows)), writeResearchOutput(`${prefix}ema-event-aggregate.csv`, toCsv(emaAggregate)),
    writeResearchOutput(`${prefix}retention-buckets.csv`, toCsv(retention)), writeResearchOutput(`${prefix}milestone-attainment.csv`, toCsv(milestones)),
    writeResearchOutput(`${prefix}interaction-tests.csv`, toCsv(interactions)),
  ])
  const researchConfig = { ...input.research, ...analysisVersions, model: input.model, factorMetadata: FACTORS }
  const summary = {
    generatedAt: Date.now(), dateRange: { from: input.research.from, to: input.research.to },
    eventsDetected: events.length, eventsUsable: events.filter((event) => event.usable).length, eventIds: events.map((event) => event.eventId),
    cooldownStress: cooldownSummary(cooldownRecords, input.research.cooldownBars, input.model.eventStressExitBars),
    universeConfiguration: universeConfig, universeTimingMode: input.research.universeTimingMode ?? 'PRE_ONSET',
    universeSizeByEvent: events.map((event) => ({ eventId: event.eventId, size: event.universeSize })),
    evaluationHorizons: input.research.evaluationHours, forwardHorizons: input.research.forwardHours,
    factorSampleCounts: factorAggregate.map((row) => ({ factor: row.factor, evaluationHours: row.evaluationHours, forwardHours: row.forwardHours, target: row.target, events: row.eventCount, sample: row.totalFinalAnalysisSample })),
    factorEventEqual: factorAggregate, emaEventEqual: emaAggregate,
    majorLimitations: [
      'Current exchangeInfo cannot restore contracts delisted before the download date; historical listing eligibility is enforced only among currently discoverable contracts.',
      'Sector classifications are a static maintained map and many symbols remain Other.',
      'Stress that returns during cooldown is recorded separately. It does not change event counts, recorded peaks or factor evaluation times, so forward outcomes can span a later wave.',
      'Results are descriptive and do not include costs, execution, funding, or multiple-testing optimization.',
    ],
    ...(input.replay && { computation: { engine: input.replay.engine, featureThreads: input.replay.parallelism } }),
    ...input.summaryMetadata,
    ...analysisVersions,
  }
  if (writeOutputs) await Promise.all([
    writeResearchOutput(`${prefix}research-config.json`, `${JSON.stringify(researchConfig, null, 2)}\n`),
    writeResearchOutput(`${prefix}research-summary.json`, `${JSON.stringify(summary, null, 2)}\n`),
  ])
  return { events, cooldownRecords, diagnostics: detection.diagnostics, universeRows, observations, factorRows, factorAggregate, emaRows, emaAggregate, retention, milestones, interactions, coverageRows, summary }
}
