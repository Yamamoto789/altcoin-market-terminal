import type { EmaState } from '../../handoff/types.ts'

export function ema(values: number[], period: number): (number | null)[] {
  const result: (number | null)[] = Array(values.length).fill(null)
  if (values.length < period || period <= 0) return result
  let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period
  result[period - 1] = current
  const multiplier = 2 / (period + 1)
  for (let index = period; index < values.length; index += 1) {
    current = values[index] * multiplier + current * (1 - multiplier)
    result[index] = current
  }
  return result
}

export interface EmaInteractions {
  ema200TestedAt: number | null
  ema200ReclaimedAt: number | null
  ema200RejectedAt: number | null
  latestRejected: boolean
}

export type ResearchEmaCategory = 'NO_TEST' | 'TESTING' | 'RECLAIMED' | 'RECLAIM_AND_HOLD' | 'REJECTED'

export interface EmaHoldQuality {
  hoursSinceEma200Reclaim: number | null
  barsAboveEma200SinceReclaim: number | null
  ema200HoldRatio: number | null
}

export function emaHoldQuality(
  timestamps: number[], closes: number[], ema200: (number | null)[], reclaimedAt: number | null,
): EmaHoldQuality {
  if (reclaimedAt === null) return { hoursSinceEma200Reclaim: null, barsAboveEma200SinceReclaim: null, ema200HoldRatio: null }
  const start = timestamps.findIndex((timestamp) => timestamp === reclaimedAt)
  if (start < 0) return { hoursSinceEma200Reclaim: null, barsAboveEma200SinceReclaim: null, ema200HoldRatio: null }
  const eligible = timestamps.slice(start).map((_, offset) => start + offset).filter((index) => ema200[index] !== null)
  if (!eligible.length) return { hoursSinceEma200Reclaim: null, barsAboveEma200SinceReclaim: null, ema200HoldRatio: null }
  const above = eligible.filter((index) => closes[index] > ema200[index]!).length
  return {
    hoursSinceEma200Reclaim: (timestamps.at(-1)! - reclaimedAt) / 3_600_000,
    barsAboveEma200SinceReclaim: above,
    ema200HoldRatio: above / eligible.length,
  }
}

export function researchEmaCategory(input: {
  testedAt: number | null; reclaimedAt: number | null; rejectedAt: number | null
  holdRatio: number | null; currentState: EmaState
}): ResearchEmaCategory {
  if (input.rejectedAt !== null || input.currentState === 'EMA200_REJECTED') return 'REJECTED'
  if (input.reclaimedAt !== null && input.holdRatio !== null && input.holdRatio >= 0.75 && input.currentState !== 'BROKEN') return 'RECLAIM_AND_HOLD'
  if (input.reclaimedAt !== null) return 'RECLAIMED'
  if (input.testedAt !== null || input.currentState === 'TESTING_EMA200') return 'TESTING'
  return 'NO_TEST'
}

export function findEmaInteractions(
  timestamps: number[], closes: number[], ema200: (number | null)[], startIndex: number,
  tolerancePct = 1, rejectionBars = 3,
): EmaInteractions {
  let tested: number | null = null
  let reclaimed: number | null = null
  let rejected: number | null = null
  let belowRun = 0
  for (let index = Math.max(1, startIndex); index < closes.length; index += 1) {
    const average = ema200[index]
    const previousAverage = ema200[index - 1]
    if (average === null || previousAverage === null) continue
    const wasBelow = closes[index - 1] <= previousAverage
    const withinBelow = closes[index] <= average && closes[index] >= average * (1 - tolerancePct / 100)
    const crossedAbove = wasBelow && closes[index] > average
    if (tested === null && wasBelow && (withinBelow || crossedAbove)) tested = timestamps[index]
    if (reclaimed === null && crossedAbove) reclaimed = timestamps[index]
    if (reclaimed !== null && closes[index] < average) {
      belowRun += 1
      if (belowRun >= rejectionBars && rejected === null) rejected = timestamps[index - rejectionBars + 1]
    } else {
      belowRun = 0
    }
  }
  const latestRejected = reclaimed !== null && belowRun >= rejectionBars
  return { ema200TestedAt: tested, ema200ReclaimedAt: reclaimed, ema200RejectedAt: rejected, latestRejected }
}

export function currentEmaState(input: {
  close: number
  fomoHigh: number
  ema20: number
  ema200: number
  latestRejected: boolean
  tolerancePct?: number
}): EmaState {
  const { close, fomoHigh, ema20, ema200, latestRejected, tolerancePct = 1 } = input
  if (close > fomoHigh && close > ema20 && ema20 > ema200) return 'LEADER'
  if (close > ema20 && ema20 > ema200) return 'TREND_RECOVERED'
  if (close > ema200 && ema20 > ema200 && close <= ema20) return 'HOLDING_EMA200'
  if (close > ema200 && ema20 <= ema200) return 'RECLAIM'
  if (latestRejected) return 'EMA200_REJECTED'
  if (close <= ema200 && close >= ema200 * (1 - tolerancePct / 100)) return 'TESTING_EMA200'
  if (close > ema20 && close < ema200) return 'BOUNCE'
  return 'BROKEN'
}
