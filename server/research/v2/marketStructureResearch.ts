import type { BinanceSymbol, MarketCandle } from '../../binance/types.ts'
import type {
  CurrentFundingState, NormalizedFunding, NormalizedLiquidation, NormalizedOpenInterest,
} from '../../domain/marketStructure.ts'
import {
  buildMarketStructureState, defaultMarketStructureThresholds,
  type MarketStructureStateResult, type MarketStructureThresholds,
} from '../../domain/marketStructureState.ts'
import {
  buildHistoricalUniverse, universeKnownAt,
  type HistoricalUniverseConfig, type UniverseTimingMode,
} from '../historicalUniverse.ts'

export type ResearchV2Sample = 'DEVELOPMENT' | 'OOS'

export interface ResearchV2EventAnchor {
  eventId: string
  eventOnsetAt: number
  eventDetectedAt: number
}

export interface ResearchV2EventUniverse extends ResearchV2EventAnchor {
  sample: ResearchV2Sample
  universeKnownAt: number
  evaluationAt: number
  universeSource: 'HISTORICAL_POINT_IN_TIME' | 'DECLARED_PRE_ONSET_CSV'
  symbols: string[]
}

export interface ResearchV2SymbolSeries {
  symbol: string
  candles: MarketCandle[]
  openInterest: NormalizedOpenInterest[]
  fundingHistory: NormalizedFunding[]
  currentFunding: CurrentFundingState | null
  liquidations: NormalizedLiquidation[]
  liquidationCoverageFrom: number | null
  liquidationCoverageTo?: number | null
  liquidationCoverageIntervals?: { startedAt: number; endedAt: number | null }[]
}

export type PriceOiState =
  | 'PRICE_UP_OI_UP'
  | 'PRICE_UP_OI_DOWN'
  | 'PRICE_DOWN_OI_UP'
  | 'PRICE_DOWN_OI_DOWN'
  | 'PRICE_FLAT_OR_OI_FLAT'
  | 'UNAVAILABLE'

export type PriceFundingState =
  | 'PRICE_UP_FUNDING_POSITIVE'
  | 'PRICE_UP_FUNDING_CONTROLLED_OR_NEGATIVE'
  | 'PRICE_DOWN_FUNDING_POSITIVE'
  | 'PRICE_DOWN_FUNDING_CONTROLLED_OR_NEGATIVE'
  | 'PRICE_FLAT'
  | 'UNAVAILABLE'

export interface ResearchV2FeatureRow extends Record<string, unknown> {
  namespace: 'RESEARCH_V2'
  sample: ResearchV2Sample
  eventId: string
  symbol: string
  universeKnownAt: number
  evaluationAt: number
  priceChangePct: number | null
  priceKnownAt: number | null
  oiDeltaPct: number | null
  oiKnownAt: number | null
  oiStale: boolean
  fundingRate: number | null
  fundingDelta: number | null
  fundingKnownAt: number | null
  fundingStale: boolean
  fundingCondition: MarketStructureStateResult['funding']['condition']
  liquidationImbalance: number | null
  observedLiquidationImbalance: number | null
  liquidationCoverage: MarketStructureStateResult['liquidations']['coverage']
  liquidationCoverageFrom: number | null
  liquidationKnownAt: number | null
  takerImbalance: number | null
  takerKnownAt: number | null
  takerStale: boolean
  priceOiState: PriceOiState
  priceFundingState: PriceFundingState
  m6State: MarketStructureStateResult['state']
  m6Completeness: number
  m6CriticalInputsComplete: boolean
  m6FullyComplete: boolean
  missingFields: string[]
  knownAtInvariant: boolean
  outcomeEvaluationPerformed: false
}

export interface ResearchV2EventCoverageRow extends Record<string, unknown> {
  eventId: string
  sample: ResearchV2Sample
  evaluationAt: number
  universeSource: ResearchV2EventUniverse['universeSource']
  universeKnownAt: number
  eligibleSymbols: number
  usableOi: number
  usableFunding: number
  usableLiquidations: number
  fullLiquidationCoverage: number
  usableTaker: number
  classifiableM6: number
  fullyCompleteM6: number
}

export interface ResearchV2CoverageReport {
  namespace: 'RESEARCH_V2'
  reportType: 'COVERAGE_ONLY'
  generatedAt: number
  sample: ResearchV2Sample
  inferenceUnit: 'EVENT'
  outcomeEvaluationPerformed: false
  events: {
    total: number
    withUsableOi: number
    withUsableFunding: number
    withUsableLiquidations: number
    withUsableTaker: number
    withClassifiableM6: number
    withFullyCompleteM6: number
  }
  observations: {
    total: number
    usableOi: number
    usableFunding: number
    usableLiquidations: number
    fullLiquidationCoverage: number
    usableTaker: number
    classifiableM6: number
    fullyCompleteM6: number
  }
  ranges: {
    oi: { from: number | null; to: number | null }
    funding: { from: number | null; to: number | null }
    liquidations: { from: number | null; to: number | null }
    taker: { from: number | null; to: number | null }
    liquidationCoverageFrom: number | null
  }
  eventCoverage: ResearchV2EventCoverageRow[]
  limitations: string[]
}

function priceOiState(price: number | null, oi: number | null): PriceOiState {
  if (price === null || oi === null) return 'UNAVAILABLE'
  if (price === 0 || oi === 0) return 'PRICE_FLAT_OR_OI_FLAT'
  if (price > 0 && oi > 0) return 'PRICE_UP_OI_UP'
  if (price > 0 && oi < 0) return 'PRICE_UP_OI_DOWN'
  if (price < 0 && oi > 0) return 'PRICE_DOWN_OI_UP'
  return 'PRICE_DOWN_OI_DOWN'
}

function priceFundingState(
  price: number | null,
  funding: MarketStructureStateResult['funding'],
): PriceFundingState {
  if (price === null || funding.rate === null) return 'UNAVAILABLE'
  if (price === 0) return 'PRICE_FLAT'
  const positive = funding.condition === 'POSITIVE' || funding.condition === 'ELEVATED_POSITIVE'
  if (price > 0) return positive ? 'PRICE_UP_FUNDING_POSITIVE' : 'PRICE_UP_FUNDING_CONTROLLED_OR_NEGATIVE'
  return positive ? 'PRICE_DOWN_FUNDING_POSITIVE' : 'PRICE_DOWN_FUNDING_CONTROLLED_OR_NEGATIVE'
}

function sourceKnownAtInvariant(state: MarketStructureStateResult, evaluationAt: number): boolean {
  return [
    state.price.startKnownAt, state.price.endKnownAt,
    state.openInterest.startKnownAt, state.openInterest.endKnownAt,
    state.funding.knownAt, state.funding.previousKnownAt,
    state.liquidations.latestKnownAt,
    state.takerFlow.knownAt,
  ].every((knownAt) => knownAt === null || knownAt <= evaluationAt)
}

export function buildResearchV2Feature(
  event: ResearchV2EventUniverse,
  series: ResearchV2SymbolSeries,
  thresholds: MarketStructureThresholds = defaultMarketStructureThresholds,
): { feature: ResearchV2FeatureRow; state: MarketStructureStateResult } {
  if (!(event.universeKnownAt < event.eventDetectedAt && event.eventDetectedAt <= event.evaluationAt)) {
    throw new Error(`Invalid universe or evaluation time for ${event.eventId}`)
  }
  const targetFrom = event.evaluationAt - thresholds.windowMs
  const intervals = series.liquidationCoverageIntervals ?? []
  const candidates = intervals.filter((interval) =>
    interval.startedAt <= event.evaluationAt && (interval.endedAt === null || interval.endedAt >= targetFrom))
  const coverageInterval = candidates.find((interval) =>
    interval.startedAt <= targetFrom && (interval.endedAt === null || interval.endedAt >= event.evaluationAt))
    ?? candidates.sort((left, right) => {
      const leftOverlap = Math.max(0, Math.min(left.endedAt ?? event.evaluationAt, event.evaluationAt) - Math.max(left.startedAt, targetFrom))
      const rightOverlap = Math.max(0, Math.min(right.endedAt ?? event.evaluationAt, event.evaluationAt) - Math.max(right.startedAt, targetFrom))
      return rightOverlap - leftOverlap
    })[0]
  const state = buildMarketStructureState({
    symbol: series.symbol, evaluationAt: event.evaluationAt, candles: series.candles,
    openInterest: series.openInterest, fundingHistory: series.fundingHistory,
    currentFunding: series.currentFunding, liquidations: series.liquidations,
    liquidationCoverageFrom: coverageInterval?.startedAt ?? series.liquidationCoverageFrom,
    liquidationCoverageTo: coverageInterval ? coverageInterval.endedAt : series.liquidationCoverageTo ?? null,
  }, thresholds)
  const knownAtInvariant = sourceKnownAtInvariant(state, event.evaluationAt)
  if (!knownAtInvariant) throw new Error(`Research V2 knownAt invariant failed for ${event.eventId}/${series.symbol}`)
  return {
    state,
    feature: {
      namespace: 'RESEARCH_V2', sample: event.sample, eventId: event.eventId,
      symbol: series.symbol, universeKnownAt: event.universeKnownAt, evaluationAt: event.evaluationAt,
      priceChangePct: state.price.changePct, priceKnownAt: state.price.endKnownAt,
      oiDeltaPct: state.openInterest.changePct, oiKnownAt: state.openInterest.endKnownAt,
      oiStale: state.openInterest.stale,
      fundingRate: state.funding.rate, fundingDelta: state.funding.change,
      fundingKnownAt: state.funding.knownAt, fundingStale: state.funding.stale,
      fundingCondition: state.funding.condition,
      liquidationImbalance: state.liquidations.imbalance,
      observedLiquidationImbalance: state.liquidations.observedImbalance,
      liquidationCoverage: state.liquidations.coverage,
      liquidationCoverageFrom: state.liquidations.coverageFrom,
      liquidationKnownAt: state.liquidations.latestKnownAt,
      takerImbalance: state.takerFlow.imbalance, takerKnownAt: state.takerFlow.knownAt,
      takerStale: state.takerFlow.stale,
      priceOiState: priceOiState(state.price.changePct, state.openInterest.changePct),
      priceFundingState: priceFundingState(state.price.changePct, state.funding),
      m6State: state.state, m6Completeness: state.dataQuality.completeness,
      m6CriticalInputsComplete: state.dataQuality.criticalInputsComplete,
      m6FullyComplete: state.dataQuality.completeness === 1,
      missingFields: state.dataQuality.missingFields,
      knownAtInvariant, outcomeEvaluationPerformed: false,
    },
  }
}

function range(values: number[]): { from: number | null; to: number | null } {
  if (!values.length) return { from: null, to: null }
  let from = values[0], to = values[0]
  for (const value of values) {
    if (value < from) from = value
    if (value > to) to = value
  }
  return { from, to }
}

export function buildResearchV2CoverageReport(input: {
  events: ResearchV2EventUniverse[]
  series: Map<string, ResearchV2SymbolSeries>
  thresholds?: MarketStructureThresholds
  sample?: ResearchV2Sample
  generatedAt?: number
}): { report: ResearchV2CoverageReport; features: ResearchV2FeatureRow[] } {
  const thresholds = input.thresholds ?? defaultMarketStructureThresholds
  const features: ResearchV2FeatureRow[] = []
  const eventCoverage: ResearchV2EventCoverageRow[] = []
  for (const event of input.events) {
    const rows = event.symbols.map((symbol) => {
      const series = input.series.get(symbol) ?? {
        symbol, candles: [], openInterest: [], fundingHistory: [], currentFunding: null,
        liquidations: [], liquidationCoverageFrom: null, liquidationCoverageTo: null,
      }
      return buildResearchV2Feature(event, series, thresholds).feature
    })
    features.push(...rows)
    eventCoverage.push({
      eventId: event.eventId, sample: event.sample, evaluationAt: event.evaluationAt,
      universeSource: event.universeSource, universeKnownAt: event.universeKnownAt,
      eligibleSymbols: rows.length,
      usableOi: rows.filter((row) => row.oiDeltaPct !== null && !row.oiStale).length,
      usableFunding: rows.filter((row) => row.fundingRate !== null && row.fundingDelta !== null && !row.fundingStale).length,
      usableLiquidations: rows.filter((row) => row.liquidationCoverage !== 'NONE').length,
      fullLiquidationCoverage: rows.filter((row) => row.liquidationCoverage === 'FULL').length,
      usableTaker: rows.filter((row) => row.takerImbalance !== null && !row.takerStale).length,
      classifiableM6: rows.filter((row) => row.m6CriticalInputsComplete).length,
      fullyCompleteM6: rows.filter((row) => row.m6FullyComplete).length,
    })
  }
  const allSeries = [...input.series.values()]
  const oiKnown = allSeries.flatMap((item) => item.openInterest.map((row) => row.knownAt))
  const fundingKnown = allSeries.flatMap((item) => item.fundingHistory.map((row) => row.knownAt))
  const liquidationKnown = allSeries.flatMap((item) => item.liquidations.map((row) => row.knownAt))
  const takerKnown = allSeries.flatMap((item) => item.candles.map((row) => row.closeTime))
  const coverageStarts = allSeries.flatMap((item) => item.liquidationCoverageIntervals?.map((interval) => interval.startedAt)
    ?? (item.liquidationCoverageFrom === null ? [] : [item.liquidationCoverageFrom]))
  const samples = new Set(input.events.map((event) => event.sample))
  if (input.sample) samples.add(input.sample)
  if (samples.size > 1) throw new Error('Research V2 coverage report cannot mix DEVELOPMENT and OOS events')
  const sample = input.events[0]?.sample ?? input.sample ?? 'DEVELOPMENT'
  const any = (field: keyof Omit<ResearchV2EventCoverageRow, 'eventId' | 'sample' | 'evaluationAt' | 'universeSource' | 'universeKnownAt'>) =>
    eventCoverage.filter((row) => Number(row[field]) > 0).length
  const report: ResearchV2CoverageReport = {
    namespace: 'RESEARCH_V2', reportType: 'COVERAGE_ONLY', generatedAt: input.generatedAt ?? Date.now(),
    sample, inferenceUnit: 'EVENT', outcomeEvaluationPerformed: false,
    events: {
      total: eventCoverage.length, withUsableOi: any('usableOi'),
      withUsableFunding: any('usableFunding'), withUsableLiquidations: any('usableLiquidations'),
      withUsableTaker: any('usableTaker'), withClassifiableM6: any('classifiableM6'),
      withFullyCompleteM6: any('fullyCompleteM6'),
    },
    observations: {
      total: features.length, usableOi: features.filter((row) => row.oiDeltaPct !== null && !row.oiStale).length,
      usableFunding: features.filter((row) => row.fundingRate !== null && row.fundingDelta !== null && !row.fundingStale).length,
      usableLiquidations: features.filter((row) => row.liquidationCoverage !== 'NONE').length,
      fullLiquidationCoverage: features.filter((row) => row.liquidationCoverage === 'FULL').length,
      usableTaker: features.filter((row) => row.takerImbalance !== null && !row.takerStale).length,
      classifiableM6: features.filter((row) => row.m6CriticalInputsComplete).length,
      fullyCompleteM6: features.filter((row) => row.m6FullyComplete).length,
    },
    ranges: {
      oi: range(oiKnown), funding: range(fundingKnown), liquidations: range(liquidationKnown),
      taker: range(takerKnown), liquidationCoverageFrom: coverageStarts.length ? Math.min(...coverageStarts) : null,
    },
    eventCoverage,
    limitations: [
      'This report measures point-in-time data coverage only and evaluates no future return or Alpha outcome.',
      'Binance historical OI is limited to the latest month available from the official endpoint.',
      'Liquidation history begins only when the local official stream collector started; unavailable history remains null.',
      'Event aggregates use events as the inference unit; symbol counts are coverage detail, not independent macro samples.',
    ],
  }
  return { report, features }
}

export function buildResearchV2PointInTimeUniverses(input: {
  events: ResearchV2EventAnchor[]
  sample: ResearchV2Sample
  evaluationHours: number
  instruments: BinanceSymbol[]
  candles: Map<string, MarketCandle[]>
  universe: HistoricalUniverseConfig
  timingMode?: UniverseTimingMode
}): ResearchV2EventUniverse[] {
  const timingMode = input.timingMode ?? 'PRE_ONSET'
  return input.events.map((event) => {
    const knownAt = universeKnownAt(timingMode, event)
    const historical = buildHistoricalUniverse({
      eventId: event.eventId, knownAt, instruments: input.instruments,
      candles: input.candles, config: input.universe,
    })
    return {
      ...event, sample: input.sample, universeKnownAt: knownAt,
      evaluationAt: event.eventDetectedAt + input.evaluationHours * 3_600_000,
      universeSource: 'HISTORICAL_POINT_IN_TIME',
      symbols: historical.selected.map((instrument) => instrument.symbol),
    }
  })
}
