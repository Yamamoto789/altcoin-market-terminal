import { analysisVersions } from '../server/version.ts'
import path from 'node:path'
import { readFile } from 'node:fs/promises'
import { DEFAULT_EXCLUDED } from '../server/binance/universe.ts'
import { isResearchInstrument } from '../server/research/historicalUniverse.ts'
import type { MarketCandle } from '../server/binance/types.ts'
import type {
  NormalizedFunding, NormalizedLiquidation, NormalizedOpenInterest,
} from '../server/domain/marketStructure.ts'
import { defaultMarketStructureThresholds } from '../server/domain/marketStructureState.ts'
import { parseArgs, toCsv, writeResearchOutput } from '../server/research/cli.ts'
import {
  buildResearchV2CoverageReport, buildResearchV2PointInTimeUniverses, type ResearchV2EventAnchor,
  type ResearchV2EventUniverse, type ResearchV2Sample, type ResearchV2SymbolSeries,
} from '../server/research/v2/marketStructureResearch.ts'
import { StorageDatabase, createStorageRepositories } from '../server/storage/index.ts'
import type { MarketStructureObservation } from '../server/storage/types.ts'

const mode = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'coverage'
if (mode !== 'coverage') throw new Error('Research V2 currently supports only the coverage mode')
const args = parseArgs(process.argv.slice(mode === process.argv[2] ? 3 : 2))
const sample = (args.get('sample') ?? 'DEVELOPMENT').toUpperCase() as ResearchV2Sample
if (sample !== 'DEVELOPMENT' && sample !== 'OOS') throw new Error('--sample must be DEVELOPMENT or OOS')
const evaluationHours = Number(args.get('evaluation-hours') ?? 4)
if (!Number.isFinite(evaluationHours) || evaluationHours < 0) throw new Error('--evaluation-hours must be a non-negative number')
const timestamp = (value: string): number => {
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : Date.parse(value)
}
const from = args.has('from') ? timestamp(args.get('from')!) : Number.NEGATIVE_INFINITY
const to = args.has('to') ? timestamp(args.get('to')!) : Number.POSITIVE_INFINITY
if (Number.isNaN(from) || Number.isNaN(to) || from > to) throw new Error('Invalid --from/--to range')
const databasePath = path.resolve(args.get('database') ?? process.env.DATABASE_PATH ?? '.data/deleveraging-monitor.sqlite')
const database = new StorageDatabase({ path: databasePath, busyTimeoutMs: Number(process.env.DATABASE_BUSY_TIMEOUT_MS ?? 5_000) })

const record = (value: unknown): Record<string, unknown> | null => value !== null && typeof value === 'object'
  ? value as Record<string, unknown> : null

function values<T>(rows: MarketStructureObservation[], required: string[]): T[] {
  return rows.flatMap((row) => {
    const value = record(row.value)
    return value && required.every((field) => field in value) ? [value as T] : []
  })
}

function parseCsv(content: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]
    if (quoted && character === '"' && content[index + 1] === '"') { field += '"'; index += 1 }
    else if (character === '"') quoted = !quoted
    else if (character === ',' && !quoted) { row.push(field); field = '' }
    else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && content[index + 1] === '\n') index += 1
      row.push(field); field = ''
      if (row.some((value) => value.length)) rows.push(row)
      row = []
    } else field += character
  }
  if (field.length || row.length) { row.push(field); rows.push(row) }
  const [header = [], ...data] = rows
  return data.map((fields) => Object.fromEntries(header.map((key, index) => [key, fields[index] ?? ''])))
}

try {
  const repositories = createStorageRepositories(database)
  const eventsFile = args.get('events-file')
  const universeFile = args.get('universe-file')
  if ((eventsFile && !universeFile) || (!eventsFile && universeFile)) {
    throw new Error('--events-file and --universe-file must be supplied together')
  }
  const universe = { universeSize: 100, liquidityLookbackDays: 7, preCrashLookbackHours: 72, emaWarmupBars: 200, intervalMs: 900_000 }
  let anchors: ResearchV2EventAnchor[] = []
  let events: ResearchV2EventUniverse[] = []
  if (eventsFile && universeFile) {
    const [eventRows, universeRows] = await Promise.all([
      readFile(path.resolve(eventsFile), 'utf8').then(parseCsv),
      readFile(path.resolve(universeFile), 'utf8').then(parseCsv),
    ])
    const symbolsByEvent = new Map<string, Set<string>>()
    const knownAtByEvent = new Map<string, number>()
    for (const row of universeRows) {
      if (row.included !== 'true' || !row.eventId || !row.symbol) continue
      const symbol = row.symbol.trim().toUpperCase()
      if (!symbol.endsWith('USDT') || DEFAULT_EXCLUDED.has(symbol)) continue
      if (row.universeKnownAt) {
        const knownAt = Number(row.universeKnownAt)
        if (!Number.isSafeInteger(knownAt) || (knownAtByEvent.has(row.eventId) && knownAtByEvent.get(row.eventId) !== knownAt)) {
          throw new Error(`Invalid or inconsistent universeKnownAt for ${row.eventId}`)
        }
        knownAtByEvent.set(row.eventId, knownAt)
      }
      const symbols = symbolsByEvent.get(row.eventId) ?? new Set<string>()
      symbols.add(symbol)
      symbolsByEvent.set(row.eventId, symbols)
    }
    events = eventRows.flatMap((row) => {
      const eventOnsetAt = Number(row.onsetAt ?? row.eventOnsetAt)
      const eventDetectedAt = Number(row.detectedAt ?? row.eventDetectedAt)
      if (!row.eventId || !Number.isSafeInteger(eventOnsetAt) || !Number.isSafeInteger(eventDetectedAt)
        || eventDetectedAt < from || eventDetectedAt > to) return []
      const knownAt = knownAtByEvent.get(row.eventId) ?? eventOnsetAt - 1
      if (knownAt >= eventOnsetAt || eventOnsetAt > eventDetectedAt) throw new Error(`Expected PRE_ONSET universe for ${row.eventId}`)
      return [{
        eventId: row.eventId, eventOnsetAt, eventDetectedAt, sample,
        universeKnownAt: knownAt,
        evaluationAt: eventDetectedAt + evaluationHours * 3_600_000,
        universeSource: 'DECLARED_PRE_ONSET_CSV' as const,
        symbols: [...new Set(symbolsByEvent.get(row.eventId) ?? [])].sort(),
      }]
    }).sort((left, right) => left.eventDetectedAt - right.eventDetectedAt)
  } else {
    anchors = repositories.events.list(10_000)
      .filter((event) => event.eventDetectedAt >= from && event.eventDetectedAt <= to)
      .sort((left, right) => left.eventDetectedAt - right.eventDetectedAt)
      .map((event) => ({ eventId: event.id, eventOnsetAt: event.eventOnsetAt, eventDetectedAt: event.eventDetectedAt }))
  }
  const instrumentRecords = repositories.instruments.list('BINANCE')
  const candidates = instrumentRecords.map((instrument) => ({
    symbol: instrument.venueSymbol, baseAsset: instrument.base, quoteAsset: instrument.quote,
    contractType: instrument.marketType, status: instrument.status,
  })).filter(isResearchInstrument)
  const instruments = new Map(instrumentRecords.map((instrument) => [instrument.venueSymbol, instrument]))
  // Source ranges remain informative even when no event archive exists yet.
  const allSymbols = new Set([...events.flatMap((event) => event.symbols), ...candidates.map((instrument) => instrument.symbol)])
  const evaluations = [...events.map((event) => event.evaluationAt), ...anchors.map((event) => event.eventDetectedAt + evaluationHours * 3_600_000)]
  const firstEvaluation = Math.min(...evaluations)
  const lastEvaluation = Math.max(...evaluations)
  const historyFrom = Number.isFinite(firstEvaluation)
    ? Math.min(
        firstEvaluation - Math.max(35 * 86_400_000, defaultMarketStructureThresholds.windowMs + defaultMarketStructureThresholds.maximumAlignmentGapMs),
        ...anchors.map((event) => event.eventOnsetAt - universe.liquidityLookbackDays * 86_400_000),
      )
    : 0
  const historyTo = Number.isFinite(lastEvaluation) ? lastEvaluation : Date.now()
  const intervals = repositories.coverageIntervals.list('BINANCE', 'LIQUIDATION', historyFrom, historyTo)
    .map((interval) => ({ startedAt: interval.startedAt, endedAt: interval.endedAt }))
  const series = new Map<string, ResearchV2SymbolSeries>()
  for (const symbol of allSymbols) {
    const instrument = instruments.get(symbol)
    if (!instrument) continue
    const candleRows = repositories.candles.listRange(instrument.id, historyFrom, historyTo)
    const candles: MarketCandle[] = candleRows.map((row) => ({
      t: row.openAt, closeTime: row.closeAt, o: row.open, h: row.high, l: row.low, c: row.close,
      v: row.baseVolume, quoteVolume: row.quoteVolume, takerBuyBase: row.takerBuyBase,
      tradeCount: row.tradeCount ?? undefined,
    }))
    const openInterest = values<NormalizedOpenInterest>(
      repositories.marketStructure.list(instrument.id, 'OPEN_INTEREST', historyFrom, historyTo),
      ['symbol', 'knownAt', 'openInterest'],
    )
    const fundingHistory = values<NormalizedFunding>(
      repositories.marketStructure.list(instrument.id, 'FUNDING', historyFrom, historyTo),
      ['symbol', 'knownAt', 'fundingRate'],
    )
    const liquidations = values<NormalizedLiquidation>(
      repositories.marketStructure.list(instrument.id, 'LIQUIDATION', historyFrom, historyTo),
      ['symbol', 'knownAt', 'exchangeTimestamp', 'side', 'notional'],
    )
    series.set(symbol, {
      symbol, candles, openInterest, fundingHistory, currentFunding: null, liquidations,
      liquidationCoverageFrom: null, liquidationCoverageTo: null,
      liquidationCoverageIntervals: intervals,
    })
  }
  if (!eventsFile) {
    events = buildResearchV2PointInTimeUniverses({
      events: anchors, sample, evaluationHours, instruments: candidates, universe,
      candles: new Map([...series].map(([symbol, data]) => [symbol, data.candles])),
    })
  }
  const { report, features } = buildResearchV2CoverageReport({ events, series, sample })
  await Promise.all([
    writeResearchOutput('v2/coverage-summary.json', `${JSON.stringify({ ...report, ...analysisVersions }, null, 2)}\n`),
    writeResearchOutput('v2/feature-coverage.csv', toCsv(features)),
    writeResearchOutput('v2/event-coverage.csv', toCsv(report.eventCoverage)),
    writeResearchOutput('v2/coverage-config.json', `${JSON.stringify({
      ...analysisVersions, namespace: 'RESEARCH_V2', mode, sample, evaluationHours, databasePath,
      universe: eventsFile ? 'DECLARED_PRE_ONSET_CSV' : { ...universe, timing: 'PRE_ONSET' },
      eventsFile: eventsFile ? path.resolve(eventsFile) : null,
      universeFile: universeFile ? path.resolve(universeFile) : null,
      from: Number.isFinite(from) ? from : null, to: Number.isFinite(to) ? to : null,
      outcomeEvaluationPerformed: false,
    }, null, 2)}\n`),
  ])
  console.log(JSON.stringify({
    mode: 'RESEARCH_V2_COVERAGE', databasePath, events: report.events,
    observations: report.observations, ranges: report.ranges,
    outcomeEvaluationPerformed: false,
  }, null, 2))
} finally {
  database.close()
}
