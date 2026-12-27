import type { MarketCandle } from '../binance/types.ts'
import {
  type CurrentFundingState,
  type NormalizedFunding,
  type NormalizedLiquidation,
  type NormalizedOpenInterest,
  completeCandleWindow, takerFlowFromCandles,
} from './marketStructure.ts'

export type MarketStructureState =
  | 'RISK_REBUILD'
  | 'SHORT_COVERING'
  | 'LEVERAGED_CHASE'
  | 'FAILED_RECOVERY'
  | 'NEUTRAL'
  | 'INCOMPLETE'

export type MarketStructureReasonCode =
  | 'PRICE_RISING'
  | 'PRICE_WEAK_OR_FALLING'
  | 'OI_RISING'
  | 'OI_RISING_SHARPLY'
  | 'OI_FALLING'
  | 'FUNDING_CONTROLLED'
  | 'FUNDING_ELEVATED'
  | 'FUNDING_INCREASING'
  | 'BUY_AGGRESSION'
  | 'SELL_AGGRESSION'
  | 'SHORT_LIQUIDATIONS_ELEVATED'
  | 'NO_STRONG_STATE_MATCH'
  | 'MISSING_PRICE_CHANGE'
  | 'MISSING_OI_CHANGE'
  | 'MISSING_FUNDING_RATE'
  | 'MISSING_FUNDING_CHANGE'
  | 'MISSING_TAKER_IMBALANCE'
  | 'LIQUIDATION_COVERAGE_PARTIAL'
  | 'LIQUIDATION_COVERAGE_NONE'
  | 'STALE_PRICE_INPUT'
  | 'STALE_OI_INPUT'
  | 'STALE_FUNDING_INPUT'
  | 'STALE_TAKER_INPUT'

export type FundingCondition =
  | 'ELEVATED_POSITIVE'
  | 'POSITIVE'
  | 'CONTROLLED'
  | 'NEGATIVE'
  | 'ELEVATED_NEGATIVE'
  | 'UNAVAILABLE'

export type LiquidationCoverage = 'FULL' | 'PARTIAL' | 'NONE'

export interface MarketStructureThresholds {
  windowMs: number
  maximumAlignmentGapMs: number
  priceStaleAfterMs: number
  oiStaleAfterMs: number
  fundingStaleAfterMs: number
  takerStaleAfterMs: number
  priceUpPct: number
  priceFlatOrDownPct: number
  oiUpPct: number
  oiSharpUpPct: number
  oiDownPct: number
  controlledFundingAbs: number
  elevatedFunding: number
  elevatedFundingChange: number
  positiveTakerImbalance: number
  negativeTakerImbalance: number
  elevatedShortLiquidationToVolumePct: number
}

export const defaultMarketStructureThresholds: MarketStructureThresholds = {
  windowMs: 4 * 60 * 60_000,
  maximumAlignmentGapMs: 20 * 60_000,
  priceStaleAfterMs: 30 * 60_000,
  oiStaleAfterMs: 30 * 60_000,
  fundingStaleAfterMs: 9 * 60 * 60_000,
  takerStaleAfterMs: 30 * 60_000,
  priceUpPct: 1,
  priceFlatOrDownPct: 0.25,
  oiUpPct: 1,
  oiSharpUpPct: 3,
  oiDownPct: -1,
  controlledFundingAbs: 0.0005,
  elevatedFunding: 0.001,
  elevatedFundingChange: 0.0002,
  positiveTakerImbalance: 0.05,
  negativeTakerImbalance: -0.05,
  elevatedShortLiquidationToVolumePct: 0.1,
}

const envNumber = (name: string, fallback: number): number => {
  const parsed = Number(process.env[name] ?? fallback)
  return Number.isFinite(parsed) ? parsed : fallback
}

export function marketStructureThresholdsFromEnv(): MarketStructureThresholds {
  return {
    windowMs: envNumber('STRUCTURE_WINDOW_MS', defaultMarketStructureThresholds.windowMs),
    maximumAlignmentGapMs: envNumber('STRUCTURE_MAX_ALIGNMENT_GAP_MS', defaultMarketStructureThresholds.maximumAlignmentGapMs),
    priceStaleAfterMs: envNumber('STRUCTURE_PRICE_STALE_AFTER_MS', defaultMarketStructureThresholds.priceStaleAfterMs),
    oiStaleAfterMs: envNumber('STRUCTURE_OI_STALE_AFTER_MS', defaultMarketStructureThresholds.oiStaleAfterMs),
    fundingStaleAfterMs: envNumber('STRUCTURE_FUNDING_STALE_AFTER_MS', defaultMarketStructureThresholds.fundingStaleAfterMs),
    takerStaleAfterMs: envNumber('STRUCTURE_TAKER_STALE_AFTER_MS', defaultMarketStructureThresholds.takerStaleAfterMs),
    priceUpPct: envNumber('STRUCTURE_PRICE_UP_PCT', defaultMarketStructureThresholds.priceUpPct),
    priceFlatOrDownPct: envNumber('STRUCTURE_PRICE_FLAT_OR_DOWN_PCT', defaultMarketStructureThresholds.priceFlatOrDownPct),
    oiUpPct: envNumber('STRUCTURE_OI_UP_PCT', defaultMarketStructureThresholds.oiUpPct),
    oiSharpUpPct: envNumber('STRUCTURE_OI_SHARP_UP_PCT', defaultMarketStructureThresholds.oiSharpUpPct),
    oiDownPct: envNumber('STRUCTURE_OI_DOWN_PCT', defaultMarketStructureThresholds.oiDownPct),
    controlledFundingAbs: envNumber('STRUCTURE_CONTROLLED_FUNDING_ABS', defaultMarketStructureThresholds.controlledFundingAbs),
    elevatedFunding: envNumber('STRUCTURE_ELEVATED_FUNDING', defaultMarketStructureThresholds.elevatedFunding),
    elevatedFundingChange: envNumber('STRUCTURE_ELEVATED_FUNDING_CHANGE', defaultMarketStructureThresholds.elevatedFundingChange),
    positiveTakerImbalance: envNumber('STRUCTURE_POSITIVE_TAKER_IMBALANCE', defaultMarketStructureThresholds.positiveTakerImbalance),
    negativeTakerImbalance: envNumber('STRUCTURE_NEGATIVE_TAKER_IMBALANCE', defaultMarketStructureThresholds.negativeTakerImbalance),
    elevatedShortLiquidationToVolumePct: envNumber(
      'STRUCTURE_ELEVATED_SHORT_LIQUIDATION_TO_VOLUME_PCT',
      defaultMarketStructureThresholds.elevatedShortLiquidationToVolumePct,
    ),
  }
}

export interface MarketStructureStateBuildInput {
  symbol: string
  evaluationAt: number
  candles: MarketCandle[]
  openInterest: NormalizedOpenInterest[]
  fundingHistory: NormalizedFunding[]
  currentFunding: CurrentFundingState | null
  currentFundingStaleAfterMs?: number
  liquidations: NormalizedLiquidation[]
  liquidationCoverageFrom: number | null
  liquidationCoverageTo?: number | null
}

export interface MarketStructureStateResult {
  symbol: string
  state: MarketStructureState
  evaluatedAt: number
  window: { configuredMs: number; startAt: number; endAt: number }
  price: {
    start: number | null
    end: number | null
    changePct: number | null
    startKnownAt: number | null
    endKnownAt: number | null
    stale: boolean
  }
  openInterest: {
    start: number | null
    end: number | null
    change: number | null
    changePct: number | null
    startKnownAt: number | null
    endKnownAt: number | null
    stale: boolean
  }
  funding: {
    rate: number | null
    previousRate: number | null
    change: number | null
    condition: FundingCondition
    knownAt: number | null
    previousKnownAt: number | null
    nextFundingTime: number | null
    intervalHours: number | null
    source: 'CURRENT' | 'HISTORY' | null
    stale: boolean
  }
  liquidations: {
    longNotional: number | null
    shortNotional: number | null
    count: number | null
    imbalance: number | null
    shortToQuoteVolumePct: number | null
    observedLongNotional: number | null
    observedShortNotional: number | null
    observedCount: number | null
    observedImbalance: number | null
    observedShortToQuoteVolumePct: number | null
    observedQuoteVolume: number | null
    coverage: LiquidationCoverage
    coverageFrom: number | null
    coverageTo: number | null
    observedFrom: number | null
    observedTo: number | null
    latestKnownAt: number | null
  }
  takerFlow: {
    buyBase: number | null
    sellBase: number | null
    buyRatio: number | null
    imbalance: number | null
    knownAt: number | null
    stale: boolean
  }
  reasonCodes: MarketStructureReasonCode[]
  dataQuality: {
    completeness: number
    confidence: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE'
    criticalInputsComplete: boolean
    stale: boolean
    missingFields: string[]
    staleFields: string[]
    liquidationCoverage: LiquidationCoverage
    confidenceMeaning: 'DATA_COMPLETENESS_ONLY'
  }
}

function latestAtOrBefore<T>(rows: T[], timestamp: (row: T) => number, at: number): T | null {
  let latest: T | null = null
  let latestAt = Number.NEGATIVE_INFINITY
  for (const row of rows) {
    const rowAt = timestamp(row)
    if (rowAt <= at && rowAt >= latestAt) {
      latest = row
      latestAt = rowAt
    }
  }
  return latest
}

function alignedBaseline<T>(rows: T[], timestamp: (row: T) => number, targetAt: number, maximumGapMs: number): T | null {
  const row = latestAtOrBefore(rows, timestamp, targetAt)
  return row !== null && targetAt - timestamp(row) <= maximumGapMs ? row : null
}

function percentChange(start: number | null, end: number | null): number | null {
  return start !== null && end !== null && start !== 0 ? (end - start) / start * 100 : null
}

function fundingCondition(rate: number | null, thresholds: MarketStructureThresholds): FundingCondition {
  if (rate === null) return 'UNAVAILABLE'
  if (rate >= thresholds.elevatedFunding) return 'ELEVATED_POSITIVE'
  if (rate <= -thresholds.elevatedFunding) return 'ELEVATED_NEGATIVE'
  if (Math.abs(rate) <= thresholds.controlledFundingAbs) return 'CONTROLLED'
  return rate > 0 ? 'POSITIVE' : 'NEGATIVE'
}

function confidenceFor(completeness: number): MarketStructureStateResult['dataQuality']['confidence'] {
  if (completeness >= 0.9) return 'HIGH'
  if (completeness >= 0.7) return 'MEDIUM'
  if (completeness > 0) return 'LOW'
  return 'NONE'
}

export function buildMarketStructureState(
  input: MarketStructureStateBuildInput,
  thresholds: MarketStructureThresholds = defaultMarketStructureThresholds,
): MarketStructureStateResult {
  const currentCandle = latestAtOrBefore(input.candles, (row) => row.closeTime, input.evaluationAt)
  const windowEnd = currentCandle?.closeTime ?? input.evaluationAt
  const windowStart = windowEnd - thresholds.windowMs
  const startCandle = input.candles.find((row) => row.closeTime === windowStart && Number.isFinite(row.c) && row.c > 0)
  const windowCandles = input.candles.filter((row) => row.closeTime > windowStart && row.closeTime <= windowEnd)
  const priceChangePct = percentChange(startCandle?.c ?? null, currentCandle?.c ?? null)
  const priceStale = currentCandle !== null && input.evaluationAt - currentCandle.closeTime > thresholds.priceStaleAfterMs

  // Historical REST rows use exchange publication time. A live premium snapshot is known only on receipt.
  const knownOi = input.openInterest.filter((row) => row.knownAt <= input.evaluationAt && Number.isFinite(row.openInterest))
  const currentOi = latestAtOrBefore(knownOi, (row) => row.exchangeTimestamp, input.evaluationAt)
  const startOi = currentOi
    ? alignedBaseline(knownOi, (row) => row.exchangeTimestamp, currentOi.exchangeTimestamp - thresholds.windowMs, thresholds.maximumAlignmentGapMs)
    : null
  const oiChange = currentOi !== null && startOi !== null ? currentOi.openInterest - startOi.openInterest : null
  const oiChangePct = percentChange(startOi?.openInterest ?? null, currentOi?.openInterest ?? null)
  const oiStale = currentOi !== null && (input.evaluationAt - currentOi.exchangeTimestamp > thresholds.oiStaleAfterMs
    || Math.abs(currentOi.exchangeTimestamp - windowEnd) > thresholds.maximumAlignmentGapMs
    || (startOi !== null && Math.abs(startOi.exchangeTimestamp - windowStart) > thresholds.maximumAlignmentGapMs))

  const historicalFunding = input.fundingHistory.filter((row) => row.knownAt <= input.evaluationAt
    && row.exchangeTimestamp <= input.evaluationAt && Number.isFinite(row.fundingRate))
  const latestHistory = latestAtOrBefore(historicalFunding, (row) => row.knownAt, input.evaluationAt)
  const currentFunding = input.currentFunding?.knownAt !== undefined && input.currentFunding.knownAt <= input.evaluationAt
    && input.currentFunding.exchangeTimestamp <= input.evaluationAt && input.currentFunding.ingestedAt <= input.evaluationAt
    && Number.isFinite(input.currentFunding.lastFundingRate) ? input.currentFunding : null
  const useCurrent = currentFunding !== null && (latestHistory === null || currentFunding.exchangeTimestamp >= latestHistory.exchangeTimestamp)
  const fundingRate = useCurrent ? currentFunding.lastFundingRate : latestHistory?.fundingRate ?? null
  const fundingKnownAt = useCurrent ? currentFunding.knownAt : latestHistory?.knownAt ?? null
  const previousFunding = fundingKnownAt === null
    ? null
    : latestAtOrBefore(historicalFunding.filter((row) => row.knownAt < fundingKnownAt), (row) => row.knownAt, fundingKnownAt - 1)
  const fundingChange = fundingRate !== null && previousFunding !== null ? fundingRate - previousFunding.fundingRate : null
  const fundingStale = useCurrent
    ? input.evaluationAt - currentFunding.exchangeTimestamp > Math.min(thresholds.fundingStaleAfterMs,
      input.currentFundingStaleAfterMs ?? thresholds.fundingStaleAfterMs)
    : fundingKnownAt !== null && input.evaluationAt - fundingKnownAt > thresholds.fundingStaleAfterMs

  const fullWindow = completeCandleWindow(windowCandles, thresholds.windowMs)
  const flow = takerFlowFromCandles(fullWindow ? windowCandles : [])
  const takerKnownAt = currentCandle?.closeTime ?? null
  const takerStale = takerKnownAt !== null && input.evaluationAt - takerKnownAt > thresholds.takerStaleAfterMs
  const liquidationCoverageTo = input.liquidationCoverageTo ?? null
  const liquidationCoverage: LiquidationCoverage = input.liquidationCoverageFrom === null
    || input.liquidationCoverageFrom >= windowEnd
    || (liquidationCoverageTo !== null && liquidationCoverageTo <= input.liquidationCoverageFrom)
    || (liquidationCoverageTo !== null && liquidationCoverageTo <= windowStart)
    ? 'NONE'
    : input.liquidationCoverageFrom <= windowStart
      && (liquidationCoverageTo === null || liquidationCoverageTo >= windowEnd) ? 'FULL' : 'PARTIAL'
  const liquidationObservedFrom = liquidationCoverage === 'NONE' ? null : Math.max(windowStart, input.liquidationCoverageFrom!)
  const liquidationObservedTo = liquidationCoverage === 'NONE'
    ? null : Math.min(windowEnd, liquidationCoverageTo ?? windowEnd)
  const observedVolumeCandles = liquidationObservedFrom === null
    ? [] : windowCandles.filter((row) => row.closeTime > liquidationObservedFrom && row.closeTime <= liquidationObservedTo!)
  // A partial candle's volume cannot be matched to only the observed fraction of that candle.
  const observedQuoteVolume = !fullWindow || !observedVolumeCandles.length
    || observedVolumeCandles[0].t !== liquidationObservedFrom! + 1
    || observedVolumeCandles.at(-1)!.closeTime !== liquidationObservedTo
    ? null : observedVolumeCandles.reduce((sum, candle) => sum + candle.quoteVolume, 0)
  const liquidationRows = input.liquidations.filter((row) =>
    liquidationObservedFrom !== null && row.knownAt <= input.evaluationAt && row.ingestedAt <= input.evaluationAt
    && row.exchangeTimestamp > liquidationObservedFrom && row.exchangeTimestamp <= liquidationObservedTo!)
  const observedLongNotional = liquidationCoverage === 'NONE'
    ? null : liquidationRows.filter((row) => row.side === 'LONG').reduce((sum, row) => sum + row.notional, 0)
  const observedShortNotional = liquidationCoverage === 'NONE'
    ? null : liquidationRows.filter((row) => row.side === 'SHORT').reduce((sum, row) => sum + row.notional, 0)
  const observedLiquidationTotal = observedLongNotional !== null && observedShortNotional !== null
    ? observedLongNotional + observedShortNotional : null
  const observedShortToQuoteVolumePct = observedShortNotional !== null && observedQuoteVolume !== null && observedQuoteVolume > 0
    ? observedShortNotional / observedQuoteVolume * 100 : null
  const longNotional = liquidationCoverage === 'FULL' ? observedLongNotional : null
  const shortNotional = liquidationCoverage === 'FULL' ? observedShortNotional : null
  const liquidationCount = liquidationCoverage === 'FULL' ? liquidationRows.length : null
  const liquidationImbalance = liquidationCoverage === 'FULL' && observedLiquidationTotal !== null && observedLiquidationTotal > 0
    ? (observedLongNotional! - observedShortNotional!) / observedLiquidationTotal : null
  const shortToQuoteVolumePct = liquidationCoverage === 'FULL' ? observedShortToQuoteVolumePct : null

  const missingFields: string[] = []
  if (priceChangePct === null) missingFields.push('price.changePct')
  if (oiChangePct === null) missingFields.push('openInterest.changePct')
  if (fundingRate === null) missingFields.push('funding.rate')
  if (fundingChange === null) missingFields.push('funding.change')
  if (!fullWindow) missingFields.push('takerFlow.window')
  if (flow.takerImbalance === null) missingFields.push('takerFlow.imbalance')
  if (liquidationCoverage === 'NONE') missingFields.push('liquidations.window')
  if (liquidationCoverage === 'PARTIAL') missingFields.push('liquidations.fullWindow')
  const staleFields: string[] = []
  if (priceStale) staleFields.push('price')
  if (oiStale) staleFields.push('openInterest')
  if (fundingStale) staleFields.push('funding')
  if (takerStale) staleFields.push('takerFlow')

  const priceScore = priceChangePct !== null && !priceStale ? 1 : 0
  const oiScore = oiChangePct !== null && !oiStale ? 1 : 0
  const fundingRateScore = fundingRate !== null && !fundingStale ? 0.5 : 0
  const fundingChangeScore = fundingChange !== null && !fundingStale ? 0.5 : 0
  const liquidationScore = liquidationCoverage === 'FULL' ? 1 : liquidationCoverage === 'PARTIAL' ? 0.5 : 0
  const takerScore = flow.takerImbalance !== null && !takerStale ? 1 : 0
  const completeness = Number(((priceScore + oiScore + fundingRateScore + fundingChangeScore + liquidationScore + takerScore) / 5).toFixed(4))
  const criticalInputsComplete = priceScore === 1 && oiScore === 1 && fundingRateScore === 0.5 && takerScore === 1

  const qualityReasons: MarketStructureReasonCode[] = []
  if (priceChangePct === null) qualityReasons.push('MISSING_PRICE_CHANGE')
  if (oiChangePct === null) qualityReasons.push('MISSING_OI_CHANGE')
  if (fundingRate === null) qualityReasons.push('MISSING_FUNDING_RATE')
  if (fundingChange === null) qualityReasons.push('MISSING_FUNDING_CHANGE')
  if (flow.takerImbalance === null) qualityReasons.push('MISSING_TAKER_IMBALANCE')
  if (liquidationCoverage === 'PARTIAL') qualityReasons.push('LIQUIDATION_COVERAGE_PARTIAL')
  if (liquidationCoverage === 'NONE') qualityReasons.push('LIQUIDATION_COVERAGE_NONE')
  if (priceStale) qualityReasons.push('STALE_PRICE_INPUT')
  if (oiStale) qualityReasons.push('STALE_OI_INPUT')
  if (fundingStale) qualityReasons.push('STALE_FUNDING_INPUT')
  if (takerStale) qualityReasons.push('STALE_TAKER_INPUT')

  let state: MarketStructureState = 'NEUTRAL'
  let stateReasons: MarketStructureReasonCode[] = []
  if (!criticalInputsComplete) {
    state = 'INCOMPLETE'
  } else if (
    priceChangePct! >= thresholds.priceUpPct && oiChangePct! >= thresholds.oiSharpUpPct
    && (fundingRate! >= thresholds.elevatedFunding || (fundingChange !== null && fundingChange >= thresholds.elevatedFundingChange))
  ) {
    state = 'LEVERAGED_CHASE'
    stateReasons = ['PRICE_RISING', 'OI_RISING_SHARPLY', fundingRate! >= thresholds.elevatedFunding ? 'FUNDING_ELEVATED' : 'FUNDING_INCREASING']
  } else if (
    priceChangePct! >= thresholds.priceUpPct
    && (oiChangePct! <= thresholds.oiDownPct
      || (oiChangePct! < 0 && observedShortToQuoteVolumePct !== null
        && observedShortToQuoteVolumePct >= thresholds.elevatedShortLiquidationToVolumePct))
  ) {
    state = 'SHORT_COVERING'
    stateReasons = ['PRICE_RISING', 'OI_FALLING']
    if (observedShortToQuoteVolumePct !== null && observedShortToQuoteVolumePct >= thresholds.elevatedShortLiquidationToVolumePct) {
      stateReasons.push('SHORT_LIQUIDATIONS_ELEVATED')
    }
  } else if (
    priceChangePct! >= thresholds.priceUpPct && oiChangePct! >= thresholds.oiUpPct
    && oiChangePct! < thresholds.oiSharpUpPct && Math.abs(fundingRate!) <= thresholds.controlledFundingAbs
    && flow.takerImbalance! >= thresholds.positiveTakerImbalance
  ) {
    state = 'RISK_REBUILD'
    stateReasons = ['PRICE_RISING', 'OI_RISING', 'FUNDING_CONTROLLED', 'BUY_AGGRESSION']
  } else if (
    priceChangePct! <= thresholds.priceFlatOrDownPct && oiChangePct! >= thresholds.oiUpPct
    && flow.takerImbalance! <= thresholds.negativeTakerImbalance
  ) {
    state = 'FAILED_RECOVERY'
    stateReasons = ['PRICE_WEAK_OR_FALLING', 'OI_RISING', 'SELL_AGGRESSION']
    if (fundingRate! >= thresholds.elevatedFunding) stateReasons.push('FUNDING_ELEVATED')
  } else {
    stateReasons = ['NO_STRONG_STATE_MATCH']
  }

  return {
    symbol: input.symbol.toUpperCase(), state, evaluatedAt: input.evaluationAt,
    window: { configuredMs: thresholds.windowMs, startAt: windowStart, endAt: windowEnd },
    price: {
      start: startCandle?.c ?? null, end: currentCandle?.c ?? null, changePct: priceChangePct,
      startKnownAt: startCandle?.closeTime ?? null, endKnownAt: currentCandle?.closeTime ?? null, stale: priceStale,
    },
    openInterest: {
      start: startOi?.openInterest ?? null, end: currentOi?.openInterest ?? null,
      change: oiChange, changePct: oiChangePct, startKnownAt: startOi?.knownAt ?? null,
      endKnownAt: currentOi?.knownAt ?? null, stale: oiStale,
    },
    funding: {
      rate: fundingRate, previousRate: previousFunding?.fundingRate ?? null, change: fundingChange,
      condition: fundingCondition(fundingRate, thresholds), knownAt: fundingKnownAt,
      previousKnownAt: previousFunding?.knownAt ?? null,
      nextFundingTime: useCurrent ? currentFunding.nextFundingTime : null,
      intervalHours: useCurrent ? currentFunding.fundingIntervalHours : null,
      source: useCurrent ? 'CURRENT' : latestHistory !== null ? 'HISTORY' : null,
      stale: fundingStale,
    },
    liquidations: {
      longNotional, shortNotional, count: liquidationCount, imbalance: liquidationImbalance,
      shortToQuoteVolumePct, observedLongNotional, observedShortNotional,
      observedCount: liquidationCoverage === 'NONE' ? null : liquidationRows.length,
      observedImbalance: observedLiquidationTotal !== null && observedLiquidationTotal > 0
        ? (observedLongNotional! - observedShortNotional!) / observedLiquidationTotal : null,
      observedShortToQuoteVolumePct, observedQuoteVolume, coverage: liquidationCoverage,
      coverageFrom: input.liquidationCoverageFrom,
      coverageTo: liquidationCoverageTo,
      observedFrom: liquidationObservedFrom,
      observedTo: liquidationObservedTo,
      latestKnownAt: liquidationRows.length ? liquidationRows.reduce((max, row) => Math.max(max, row.knownAt), 0) : null,
    },
    takerFlow: {
      buyBase: flow.takerBuyBase, sellBase: flow.takerSellBase, buyRatio: flow.takerBuyRatio,
      imbalance: flow.takerImbalance, knownAt: takerKnownAt, stale: takerStale,
    },
    reasonCodes: [...stateReasons, ...qualityReasons],
    dataQuality: {
      completeness, confidence: confidenceFor(completeness), criticalInputsComplete,
      stale: staleFields.length > 0, missingFields, staleFields,
      liquidationCoverage, confidenceMeaning: 'DATA_COMPLETENESS_ONLY',
    },
  }
}
