import type { MarketMath } from '../compute/marketMath.ts'
import { observationGroups, numeric as values, observedHitRate, observedMedian } from './observationStats.ts'
import { isResearchInstrument } from './historicalUniverse.ts'
import type { EmaState, Sector } from '../../handoff/types.ts'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../binance/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { sectorFor } from '../config/sectors.ts'
import { analyzeRecoveryUniverse } from '../domain/analysis.ts'
import { emaHoldQuality, researchEmaCategory, type ResearchEmaCategory } from '../domain/ema.ts'
import { normalizedGiveBack, recoveryRatio, recoveryRetention, recoverySlope, recoveryVelocitySinceLow } from '../domain/recovery.ts'
import { median, spearmanRankCorrelation } from '../domain/statistics.ts'

export type FactorDirection = 'HIGHER_IS_STRONGER' | 'LOWER_IS_STRONGER'

export interface ValidationOptions {
  eventStartAt: number
  eventId?: string
  eventOnsetAt?: number
  eventDetectedAt?: number
  stressPeakAt: number
  evaluationAnchor: 'start' | 'peak' | 'detected'
  evaluationHours: number[]
  forwardHours: number[]
  minimumVelocityHours?: number
}

export interface FactorObservation extends Record<string, unknown> {
  eventId: string
  symbol: string
  sector: Sector
  eventStartAt: number
  eventOnsetAt: number
  eventDetectedAt: number
  stressPeakAt: number
  evaluationAt: number
  evaluationHours: number
  forwardHours: number
  hoursSinceOnset: number
  hoursSinceStressPeak: number
  recoveryPct: number
  maxRecoveryPct: number
  giveBackPct: number
  recoveryRetention: number | null
  normalizedGiveBack: number | null
  recoveryVelocitySinceLow: number | null
  recoverySlope1h: number | null
  recoverySlope2h: number | null
  recoverySlope4h: number | null
  t25Hours: number | null
  t50Hours: number | null
  t80Hours: number | null
  reachedT25: boolean
  reachedT50: boolean
  reachedT80: boolean
  pathEfficiency: number
  emaState: EmaState
  emaResearchCategory: ResearchEmaCategory
  ema200Tested: boolean
  ema200Reclaimed: boolean
  ema200Rejected: boolean
  hoursSinceEma200Reclaim: number | null
  barsAboveEma200SinceReclaim: number | null
  ema200HoldRatio: number | null
  distanceFromEma200Pct: number
  distanceFromEma20Pct: number
  excessRecoveryPct: number
  alphaZ: number
  vsBtcPct: number | null
  vsEthPct: number | null
  vsSectorPct: number | null
  volumeZ: number | null
  takerBuyRatio: number | null
  forwardReturnPct: number | null
  forwardVsBtcPct: number | null
  forwardVsEthPct: number | null
  forwardVsSectorPct: number | null
  pointInTimeUniverseMedianForwardReturn: number | null
  pointInTimeUniverseForwardSample: number
  eventEligibleMedianForwardReturn: number | null
  eventEligibleForwardSample: number
  forwardCloseMFEPct: number | null
  forwardCloseMAEPct: number | null
  forwardCloseMaxDrawdownPct: number | null
  forwardIntrabarMFEPct: number | null
  forwardIntrabarMAEPct: number | null
  /** @deprecated Use forwardCloseMFEPct. */
  futureMaximumReturnPct: number | null
  /** @deprecated Use forwardCloseMAEPct. */
  forwardMAEPct: number | null
  /** @deprecated Use forwardCloseMaxDrawdownPct. */
  forwardMaxDrawdownPct: number | null
  laterBrokeFomoHigh: boolean | null
}

export interface EvaluationCoverage extends Record<string, unknown> {
  eventId: string
  evaluationAt: number
  evaluationHours: number
  totalUniverse: number
  structuralLowConfirmed: number
  eventEligible: number
  excluded: string
}

export interface FactorSummary extends Record<string, unknown> {
  eventId: string
  evaluationHours: number
  forwardHours: number
  factor: string
  factorKey: string
  direction: FactorDirection
  target: string
  totalUniverse: number
  eventEligible: number
  structuralLowConfirmed: number
  eligibleSample: number
  factorAvailable: number
  outcomeAvailable: number
  finalAnalysisSample: number
  spearman: number | null
  orientedSpearman: number | null
  /** Can exceed a fifth of the sample when the cutoff value is tied. 0 = no valid split. */
  topQuintileCount: number
  bottomQuintileCount: number
  topMedian: number | null
  bottomMedian: number | null
  medianSpread: number | null
  topHitRateVsEventEligiblePct: number | null
  topHitRateVsPointInTimeUniversePct: number | null
  /** @deprecated Compatibility alias for topHitRateVsEventEligiblePct. */
  topHitRateVsUniversePct: number | null
  topHitRateVsBtcPct: number | null
  topHitRateVsEthPct: number | null
  topHitRateVsSectorPct: number | null
}

export interface EmaStateSummary extends Record<string, unknown> {
  eventId: string
  evaluationHours: number
  forwardHours: number
  emaCategory: ResearchEmaCategory
  sampleCount: number
  medianForwardReturnPct: number
  medianForwardVsBtcPct: number | null
  medianForwardVsEthPct: number | null
  medianForwardVsSectorPct: number | null
  hitRateVsEventEligiblePct: number
  hitRateVsPointInTimeUniversePct: number | null
  /** @deprecated Compatibility alias for hitRateVsEventEligiblePct. */
  hitRateVsUniversePct: number
  hitRateVsBtcPct: number | null
  hitRateVsEthPct: number | null
  hitRateVsSectorPct: number | null
  medianForwardCloseMAEPct: number
  medianForwardCloseMaxDrawdownPct: number
  medianForwardIntrabarMAEPct: number
  medianForwardIntrabarMFEPct: number
  /** @deprecated Compatibility alias for medianForwardCloseMAEPct. */
  medianForwardMAEPct: number
  /** @deprecated Compatibility alias for medianForwardCloseMaxDrawdownPct. */
  medianForwardMaxDrawdownPct: number
  laterBreaksFomoHighPct: number
}

export interface FactorValidationResult {
  observations: FactorObservation[]
  factorSummary: FactorSummary[]
  emaStateSummary: EmaStateSummary[]
  evaluationCoverage: EvaluationCoverage[]
}

export const FACTORS = [
  { label: 'Recovery', key: 'recoveryPct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RECOVERY_LEVEL' },
  { label: 'Max Recovery', key: 'maxRecoveryPct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RECOVERY_LEVEL' },
  { label: 'Give Back', key: 'giveBackPct', direction: 'LOWER_IS_STRONGER', dependencyGroup: 'RETENTION' },
  { label: 'Recovery Retention', key: 'recoveryRetention', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RETENTION' },
  { label: 'Normalized Give Back', key: 'normalizedGiveBack', direction: 'LOWER_IS_STRONGER', dependencyGroup: 'RETENTION', monotonicDuplicateOf: 'recoveryRetention' },
  { label: 'Recovery Velocity', key: 'recoveryVelocitySinceLow', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RECOVERY_SPEED' },
  { label: 'Recovery Slope 1h', key: 'recoverySlope1h', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RECOVERY_SLOPE' },
  { label: 'Recovery Slope 2h', key: 'recoverySlope2h', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RECOVERY_SLOPE' },
  { label: 'Recovery Slope 4h', key: 'recoverySlope4h', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RECOVERY_SLOPE' },
  { label: 'T25', key: 't25Hours', direction: 'LOWER_IS_STRONGER', dependencyGroup: 'RECOVERY_SPEED' },
  { label: 'T50', key: 't50Hours', direction: 'LOWER_IS_STRONGER', dependencyGroup: 'RECOVERY_SPEED' },
  { label: 'T80', key: 't80Hours', direction: 'LOWER_IS_STRONGER', dependencyGroup: 'RECOVERY_SPEED' },
  { label: 'Path Efficiency', key: 'pathEfficiency', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'PATH' },
  { label: 'Excess Recovery', key: 'excessRecoveryPct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RELATIVE_STRENGTH' },
  { label: 'Alpha Z', key: 'alphaZ', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RELATIVE_STRENGTH' },
  { label: 'vs BTC', key: 'vsBtcPct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RELATIVE_STRENGTH' },
  { label: 'vs ETH', key: 'vsEthPct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RELATIVE_STRENGTH' },
  { label: 'vs Sector', key: 'vsSectorPct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'RELATIVE_STRENGTH' },
  { label: 'Volume Z', key: 'volumeZ', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'FLOW' },
  { label: 'Taker Buy', key: 'takerBuyRatio', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'FLOW' },
  { label: 'EMA200 Hold Ratio', key: 'ema200HoldRatio', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'EMA_HOLD' },
  { label: 'Distance From EMA200', key: 'distanceFromEma200Pct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'EMA_DISTANCE' },
  { label: 'Distance From EMA20', key: 'distanceFromEma20Pct', direction: 'HIGHER_IS_STRONGER', dependencyGroup: 'EMA_DISTANCE' },
] as const satisfies readonly { label: string; key: keyof FactorObservation; direction: FactorDirection; dependencyGroup: string; monotonicDuplicateOf?: string }[]

const TARGETS = ['forwardReturnPct', 'forwardVsBtcPct', 'forwardVsEthPct', 'forwardVsSectorPct'] as const

export function sliceSeriesPointInTime(candles: MarketCandle[], evaluationAt: number): MarketCandle[] {
  return candles.filter((candle) => candle.closeTime <= evaluationAt)
}

function lastKnown(candles: MarketCandle[] | undefined, at: number): MarketCandle | null {
  if (!candles) return null
  for (let index = candles.length - 1; index >= 0; index -= 1) if (candles[index].closeTime <= at) return candles[index]
  return null
}

export function forwardOutcome(candles: MarketCandle[] | undefined, evaluationAt: number, forwardHours: number, intervalMs: number) {
  const start = lastKnown(candles, evaluationAt)
  const endAt = evaluationAt + forwardHours * 3_600_000
  const end = lastKnown(candles, endAt)
  if (!candles || !start || !end || start.c <= 0 || !Number.isFinite(start.c)
    || start.closeTime !== start.t + intervalMs - 1 || end.t <= start.t || evaluationAt - start.closeTime >= intervalMs || endAt - end.closeTime >= intervalMs) return null
  const window = candles.filter((candle) => candle.t > start.t && candle.closeTime <= endAt)
  // Keep one consistent, contiguous sample for endpoint returns and path-dependent risk metrics.
  if (window.length !== forwardHours * 3_600_000 / intervalMs || window.some((bar, index) =>
    bar.t !== start.t + (index + 1) * intervalMs || bar.closeTime !== start.closeTime + (index + 1) * intervalMs
    || ![bar.c, bar.h, bar.l].every((price) => Number.isFinite(price) && price > 0)
    || bar.l > bar.c || bar.h < bar.c)) return null
  const closeReturns = window.map((candle) => (candle.c - start.c) / start.c * 100)
  let runningPeak = start.c
  let trueMaxDrawdown = 0
  for (const candle of window) {
    runningPeak = Math.max(runningPeak, candle.c)
    trueMaxDrawdown = Math.min(trueMaxDrawdown, (candle.c - runningPeak) / runningPeak * 100)
  }
  return {
    returnPct: (end.c - start.c) / start.c * 100,
    forwardCloseMFEPct: Math.max(...closeReturns), forwardCloseMAEPct: Math.min(...closeReturns),
    forwardCloseMaxDrawdownPct: trueMaxDrawdown,
    forwardIntrabarMFEPct: Math.max(...window.map((candle) => (candle.h - start.c) / start.c * 100)),
    forwardIntrabarMAEPct: Math.min(...window.map((candle) => (candle.l - start.c) / start.c * 100)),
    window,
  }
}

const structuralCount = (excluded: { reason: string; count: number }[], computed: number) =>
  computed + (excluded.find((group) => group.reason === 'drawdown below event threshold')?.count ?? 0)

const rate = (numerator: number, denominator: number) => denominator ? numerator / denominator * 100 : 0

/**
 * Indexes of the strongest and weakest fifth, chosen by signal value alone.
 * A tie at a cutoff brings in its whole group, so symbol names and input order
 * cannot decide membership. When one tied group reaches both cutoffs there is
 * no top-versus-bottom contrast and both sides are empty.
 */
export function quintileSplit(signals: number[]): { top: number[]; bottom: number[] } {
  if (signals.length < 5) return { top: [], bottom: [] }
  const ordered = [...signals].sort((a, b) => b - a)
  const size = Math.floor(signals.length * 0.2)
  const topCut = ordered[size - 1], bottomCut = ordered[ordered.length - size]
  if (topCut === bottomCut) return { top: [], bottom: [] }
  const where = (test: (signal: number) => boolean) => signals.flatMap((signal, index) => test(signal) ? [index] : [])
  return { top: where((signal) => signal >= topCut), bottom: where((signal) => signal <= bottomCut) }
}

export function summarizeFactors(observations: FactorObservation[], coverage: EvaluationCoverage[]): FactorSummary[] {
  const summaries: FactorSummary[] = []
  for (const group of observationGroups(observations)) {
    const { eventId, evaluationHours, forwardHours } = group[0]
    const rows = group
    const counts = coverage.find((item) => item.eventId === eventId && item.evaluationHours === evaluationHours)!
    const eventEligibleRawMedian = rows.find((row) => typeof row.eventEligibleMedianForwardReturn === 'number')?.eventEligibleMedianForwardReturn
      ?? median(values(rows, 'forwardReturnPct'))
    const pointInTimeUniverseRawMedian = rows.find((row) => typeof row.pointInTimeUniverseMedianForwardReturn === 'number')?.pointInTimeUniverseMedianForwardReturn ?? null
    for (const factor of FACTORS) for (const target of TARGETS) {
      const factorRows = rows.filter((row) => Number.isFinite(row[factor.key]))
      const paired = factorRows.filter((row) => Number.isFinite(row[target]))
      const rawFactor = paired.map((row) => row[factor.key] as number)
      const oriented = rawFactor.map((value) => factor.direction === 'LOWER_IS_STRONGER' ? -value : value)
      const outcomes = paired.map((row) => row[target] as number)
      const split = quintileSplit(oriented)
      const member = (index: number) => ({ row: paired[index], outcome: outcomes[index] })
      const top = split.top.map(member), bottom = split.bottom.map(member)
      const topMedian = top.length ? median(top.map((item) => item.outcome)) : null
      const bottomMedian = bottom.length ? median(bottom.map((item) => item.outcome)) : null
      const topRows = top.map((item) => item.row)
      summaries.push({
        eventId, evaluationHours, forwardHours, factor: factor.label, factorKey: factor.key, direction: factor.direction, target,
        totalUniverse: Number(counts.totalUniverse), eventEligible: Number(counts.eventEligible), structuralLowConfirmed: Number(counts.structuralLowConfirmed),
        eligibleSample: rows.length, factorAvailable: factorRows.length, outcomeAvailable: rows.filter((row) => Number.isFinite(row[target])).length,
        finalAnalysisSample: paired.length, spearman: spearmanRankCorrelation(rawFactor, outcomes),
        orientedSpearman: spearmanRankCorrelation(oriented, outcomes), topQuintileCount: top.length, bottomQuintileCount: bottom.length,
        topMedian, bottomMedian, medianSpread: topMedian === null || bottomMedian === null ? null : topMedian - bottomMedian,
        topHitRateVsEventEligiblePct: top.length ? rate(top.filter((item) => item.row.forwardReturnPct! > eventEligibleRawMedian).length, top.length) : null,
        topHitRateVsPointInTimeUniversePct: top.length && pointInTimeUniverseRawMedian !== null
          ? rate(top.filter((item) => item.row.forwardReturnPct! > pointInTimeUniverseRawMedian).length, top.length) : null,
        topHitRateVsUniversePct: top.length ? rate(top.filter((item) => item.row.forwardReturnPct! > eventEligibleRawMedian).length, top.length) : null,
        topHitRateVsBtcPct: observedHitRate(values(topRows, 'forwardVsBtcPct')),
        topHitRateVsEthPct: observedHitRate(values(topRows, 'forwardVsEthPct')),
        topHitRateVsSectorPct: observedHitRate(values(topRows, 'forwardVsSectorPct')),
      })
    }
  }
  return summaries
}

export function summarizeEma(observations: FactorObservation[]): EmaStateSummary[] {
  const summaries: EmaStateSummary[] = []
  for (const group of observationGroups(observations)) {
    const { eventId, evaluationHours, forwardHours } = group[0]
    const rows = group.filter((row) => row.forwardReturnPct !== null)
    const eventEligibleMedian = rows.find((row) => typeof row.eventEligibleMedianForwardReturn === 'number')?.eventEligibleMedianForwardReturn
      ?? median(rows.map((row) => row.forwardReturnPct!))
    const pointInTimeUniverseMedian = rows.find((row) => typeof row.pointInTimeUniverseMedianForwardReturn === 'number')?.pointInTimeUniverseMedianForwardReturn ?? null
    for (const category of [...new Set(rows.map((row) => row.emaResearchCategory))]) {
      const members = rows.filter((row) => row.emaResearchCategory === category)
      summaries.push({
        eventId, evaluationHours, forwardHours, emaCategory: category, sampleCount: members.length,
        medianForwardReturnPct: median(values(members, 'forwardReturnPct')), medianForwardVsBtcPct: observedMedian(values(members, 'forwardVsBtcPct')),
        medianForwardVsEthPct: observedMedian(values(members, 'forwardVsEthPct')), medianForwardVsSectorPct: observedMedian(values(members, 'forwardVsSectorPct')),
        hitRateVsEventEligiblePct: rate(members.filter((row) => row.forwardReturnPct! > eventEligibleMedian).length, members.length),
        hitRateVsPointInTimeUniversePct: pointInTimeUniverseMedian === null ? null
          : rate(members.filter((row) => row.forwardReturnPct! > pointInTimeUniverseMedian).length, members.length),
        hitRateVsUniversePct: rate(members.filter((row) => row.forwardReturnPct! > eventEligibleMedian).length, members.length),
        hitRateVsBtcPct: observedHitRate(values(members, 'forwardVsBtcPct')),
        hitRateVsEthPct: observedHitRate(values(members, 'forwardVsEthPct')),
        hitRateVsSectorPct: observedHitRate(values(members, 'forwardVsSectorPct')),
        medianForwardCloseMAEPct: median(values(members, 'forwardCloseMAEPct')),
        medianForwardCloseMaxDrawdownPct: median(values(members, 'forwardCloseMaxDrawdownPct')),
        medianForwardIntrabarMAEPct: median(values(members, 'forwardIntrabarMAEPct')),
        medianForwardIntrabarMFEPct: median(values(members, 'forwardIntrabarMFEPct')),
        medianForwardMAEPct: median(values(members, 'forwardCloseMAEPct')),
        medianForwardMaxDrawdownPct: median(values(members, 'forwardCloseMaxDrawdownPct')),
        laterBreaksFomoHighPct: rate(members.filter((row) => row.laterBrokeFomoHigh).length, members.length),
      })
    }
  }
  return summaries
}

export function validateFactors(input: {
  math?: MarketMath
  instruments: BinanceSymbol[]; candles: Map<string, MarketCandle[]>; tickers: Map<string, BinanceTicker>
  config: RecoveryModelConfig; options: ValidationOptions; totalUniverse: number
}): FactorValidationResult {
  const instruments = input.instruments.filter(isResearchInstrument)
  const observations: FactorObservation[] = [], evaluationCoverage: EvaluationCoverage[] = []
  const eventOnsetAt = input.options.eventOnsetAt ?? input.options.eventStartAt
  const eventDetectedAt = input.options.eventDetectedAt ?? input.options.eventStartAt
  const eventId = input.options.eventId ?? `EVT-${new Date(eventDetectedAt).toISOString()}`
  const anchor = input.options.evaluationAnchor === 'peak' ? input.options.stressPeakAt : eventDetectedAt
  for (const evaluationHours of input.options.evaluationHours) {
    const evaluationAt = anchor + evaluationHours * 3_600_000
    const pointInTime = new Map([...input.candles].flatMap(([symbol, candles]) => {
      const sliced = sliceSeriesPointInTime(candles, evaluationAt), latest = sliced.at(-1)
      return latest && evaluationAt - latest.closeTime < input.config.intervalMs ? [[symbol, sliced] as const] : []
    }))
    if (!pointInTime.has('BTCUSDT') || !pointInTime.has('ETHUSDT')) {
      evaluationCoverage.push({ eventId, evaluationAt, evaluationHours, totalUniverse: input.totalUniverse, structuralLowConfirmed: 0, eventEligible: 0, excluded: 'evaluation horizon unavailable' })
      continue
    }
    const config = { ...input.config, eventStartAt: eventOnsetAt, eventStressPeakAt: Math.min(input.options.stressPeakAt, evaluationAt) }
    let analysis: ReturnType<typeof analyzeRecoveryUniverse>
    try { analysis = analyzeRecoveryUniverse({ ranking: instruments, candles: pointInTime, tickers: input.tickers, failures: new Map() }, config, false, input.math) }
    catch {
      evaluationCoverage.push({ eventId, evaluationAt, evaluationHours, totalUniverse: input.totalUniverse, structuralLowConfirmed: 0, eventEligible: 0, excluded: 'snapshot unavailable' })
      continue
    }
    evaluationCoverage.push({
      eventId, evaluationAt, evaluationHours, totalUniverse: input.totalUniverse,
      structuralLowConfirmed: structuralCount(analysis.coverage.excluded, analysis.coverage.computed), eventEligible: analysis.assets.length,
      excluded: analysis.coverage.excluded.map((group) => `${group.reason}:${group.count}`).join('|'),
    })
    for (const forwardHours of input.options.forwardHours) {
      const btc = forwardOutcome(input.candles.get('BTCUSDT'), evaluationAt, forwardHours, input.config.intervalMs)
      const eth = forwardOutcome(input.candles.get('ETHUSDT'), evaluationAt, forwardHours, input.config.intervalMs)
      const outcomeBySymbol = new Map(instruments.map((instrument) => [instrument.symbol, forwardOutcome(input.candles.get(instrument.symbol), evaluationAt, forwardHours, input.config.intervalMs)]))
      const pointInTimeUniverseReturns = [...outcomeBySymbol.values()].flatMap((outcome) => outcome ? [outcome.returnPct] : [])
      const eventEligibleReturns = analysis.assets.flatMap((asset) => {
        const outcome = outcomeBySymbol.get(asset.symbol)
        return outcome ? [outcome.returnPct] : []
      })
      const pointInTimeUniverseMedianForwardReturn = pointInTimeUniverseReturns.length ? median(pointInTimeUniverseReturns) : null
      const eventEligibleMedianForwardReturn = eventEligibleReturns.length ? median(eventEligibleReturns) : null
      for (const asset of analysis.assets) {
        const outcome = outcomeBySymbol.get(asset.symbol) ?? null
        const peers = instruments.filter((instrument) => instrument.symbol !== asset.symbol && sectorFor(instrument.baseAsset) === asset.sector)
          .flatMap((instrument) => outcomeBySymbol.get(instrument.symbol)?.returnPct ?? null).filter((value): value is number => value !== null)
        const detail = analysis.details.get(asset.symbol)!
        const path = detail.series.candles.map((candle, index) => ({ t: candle.t, value: recoveryRatio(candle.c, asset.crash.structuralLow, asset.crash.fomoHigh), index }))
          .filter((item) => item.t >= asset.crash.crashLowAt)
        const hold = emaHoldQuality(detail.series.candles.map((candle) => candle.t), detail.series.candles.map((candle) => candle.c), detail.series.ema200, asset.trend.ema200ReclaimedAt)
        const last = detail.series.candles.at(-1)!
        const hoursSinceLow = (last.t - asset.crash.crashLowAt) / 3_600_000
        const retained = recoveryRetention(asset.recovery.recoveryPct, asset.recovery.maxRecoveryPct)
        const category = researchEmaCategory({ testedAt: asset.trend.ema200TestedAt, reclaimedAt: asset.trend.ema200ReclaimedAt, rejectedAt: asset.trend.ema200RejectedAt, holdRatio: hold.ema200HoldRatio, currentState: asset.trend.state })
        observations.push({
          eventId, symbol: asset.symbol, sector: asset.sector, eventStartAt: eventOnsetAt, eventOnsetAt, eventDetectedAt,
          stressPeakAt: input.options.stressPeakAt, evaluationAt, evaluationHours, forwardHours,
          hoursSinceOnset: (evaluationAt - eventOnsetAt) / 3_600_000, hoursSinceStressPeak: (evaluationAt - input.options.stressPeakAt) / 3_600_000,
          recoveryPct: asset.recovery.recoveryPct, maxRecoveryPct: asset.recovery.maxRecoveryPct,
          giveBackPct: asset.recovery.maxRecoveryPct - asset.recovery.recoveryPct, recoveryRetention: retained,
          normalizedGiveBack: normalizedGiveBack(asset.recovery.recoveryPct, asset.recovery.maxRecoveryPct),
          recoveryVelocitySinceLow: recoveryVelocitySinceLow(asset.recovery.recoveryPct, hoursSinceLow, input.options.minimumVelocityHours ?? 1),
          recoverySlope1h: recoverySlope(path.map((item) => item.t), path.map((item) => item.value), last.t, 1),
          recoverySlope2h: recoverySlope(path.map((item) => item.t), path.map((item) => item.value), last.t, 2),
          recoverySlope4h: recoverySlope(path.map((item) => item.t), path.map((item) => item.value), last.t, 4),
          t25Hours: asset.recovery.t25Hours, t50Hours: asset.recovery.t50Hours, t80Hours: asset.recovery.t80Hours,
          reachedT25: asset.recovery.t25Hours !== null, reachedT50: asset.recovery.t50Hours !== null, reachedT80: asset.recovery.t80Hours !== null,
          pathEfficiency: asset.recovery.pathEfficiency, emaState: asset.trend.state, emaResearchCategory: category,
          ema200Tested: asset.trend.ema200TestedAt !== null, ema200Reclaimed: asset.trend.ema200ReclaimedAt !== null, ema200Rejected: asset.trend.ema200RejectedAt !== null,
          ...hold, distanceFromEma200Pct: (last.c - asset.trend.ema200) / asset.trend.ema200 * 100,
          distanceFromEma20Pct: (last.c - asset.trend.ema20) / asset.trend.ema20 * 100,
          excessRecoveryPct: asset.relative.deleveragingAlphaPct, alphaZ: asset.relative.alphaZ,
          vsBtcPct: asset.relative.vsBtcPct, vsEthPct: asset.relative.vsEthPct, vsSectorPct: asset.relative.vsSectorPct,
          volumeZ: asset.flow.volumeZ, takerBuyRatio: asset.flow.takerBuyRatio,
          forwardReturnPct: outcome?.returnPct ?? null, forwardVsBtcPct: outcome && btc ? outcome.returnPct - btc.returnPct : null,
          forwardVsEthPct: outcome && eth ? outcome.returnPct - eth.returnPct : null,
          forwardVsSectorPct: outcome && peers.length >= 2 ? outcome.returnPct - median(peers) : null,
          pointInTimeUniverseMedianForwardReturn, pointInTimeUniverseForwardSample: pointInTimeUniverseReturns.length,
          eventEligibleMedianForwardReturn, eventEligibleForwardSample: eventEligibleReturns.length,
          forwardCloseMFEPct: outcome?.forwardCloseMFEPct ?? null, forwardCloseMAEPct: outcome?.forwardCloseMAEPct ?? null,
          forwardCloseMaxDrawdownPct: outcome?.forwardCloseMaxDrawdownPct ?? null,
          forwardIntrabarMFEPct: outcome?.forwardIntrabarMFEPct ?? null, forwardIntrabarMAEPct: outcome?.forwardIntrabarMAEPct ?? null,
          futureMaximumReturnPct: outcome?.forwardCloseMFEPct ?? null, forwardMAEPct: outcome?.forwardCloseMAEPct ?? null,
          forwardMaxDrawdownPct: outcome?.forwardCloseMaxDrawdownPct ?? null,
          laterBrokeFomoHigh: outcome ? outcome.window.some((candle) => candle.c > asset.crash.fomoHigh) : null,
        })
      }
    }
  }
  return { observations, factorSummary: summarizeFactors(observations, evaluationCoverage), emaStateSummary: summarizeEma(observations), evaluationCoverage }
}
