import type { VenueInstrumentFeed } from '../venues/feedManager.ts'
import type { RelativeValueComparison } from './relativeValue.ts'
import { estimateDepthExecution } from './depthModel.ts'
import type { OpportunityDepthTier } from './opportunityScanner.ts'

export interface RoundTripScenario {
  holdingMinutes: number
  convergencePrice: number
  exitSpreadAndImpactPct: number
  exitFeesPct: number | null
  fundingCostPct: number | null
  failedHedgeLossPct: number | null
  netEdgePct: number | null
}

// All percentage points are relative to the long entry's filled notional.
// At most one announced funding payment per venue can be estimated.
function fundingPayment(rate: number | null, next: number | null, interval: number | null, now: number, end: number) {
  if (end === now) return 0
  if (next === null || !Number.isFinite(next) || next <= now) return null
  if (next > end) return 0
  if (interval === null || !(interval > 0) || next + interval * 3_600_000 <= end) return null
  return rate
}

export function estimateRoundTrip(
  buy: VenueInstrumentFeed, sell: VenueInstrumentFeed, entry: OpportunityDepthTier,
  fees: { buy: number | null; sell: number | null }, entryNetPct: number | null,
  comparison: RelativeValueComparison, now: number, holdingMinutes: number,
): RoundTripScenario | null {
  if (!entry.sufficientLiquidity || !entry.buy.vwap || !entry.sell.vwap) return null
  const quantity = entry.buy.baseQuantity
  const closeLong = estimateDepthExecution(buy.instrument, buy.depth, 'SELL', entry.notional, quantity)
  const closeShort = estimateDepthExecution(sell.instrument, sell.depth, 'BUY', entry.notional, quantity)
  if (!closeLong.sufficientLiquidity || !closeShort.sufficientLiquidity || !closeLong.vwap || !closeShort.vwap ||
      !entry.buy.topPrice || !entry.sell.topPrice || !closeLong.topPrice || !closeShort.topPrice) return null

  // Assume both books converge to a common mid, preserving each side's relative
  // spread and depth impact. Future execution prices are not observed.
  const longMid = (entry.buy.topPrice + closeLong.topPrice) / 2
  const shortMid = (entry.sell.topPrice + closeShort.topPrice) / 2
  const convergencePrice = (longMid + shortMid) / 2
  const closeBid = convergencePrice * (closeLong.vwap / longMid)
  const closeAsk = convergencePrice * (closeShort.vwap / shortMid)
  const basis = entry.buy.vwap
  const exitSpreadAndImpactPct = (closeAsk - closeBid) / basis * 100
  const exitFeesPct = fees.buy === null || fees.sell === null ? null : (closeBid * fees.buy + closeAsk * fees.sell) / basis

  const f = comparison.funding
  const end = now + holdingMinutes * 60_000
  const a = fundingPayment(f.rateA, f.nextFundingAtA, f.intervalHoursA, now, end)
  const b = fundingPayment(f.rateB, f.nextFundingAtB, f.intervalHoursB, now, end)
  const longIsA = buy.instrument.venue === comparison.venueA
  const fundingCostPct = a === null || b === null ? null
    : ((longIsA ? a - b : b - a) * convergencePrice / basis) * 100

  // Stress scenario: one leg fills and the hedge fails. Immediately reverse
  // that fill against the current book. Do not assign a success probability.
  const failedHedgeLossPct = fees.buy === null || fees.sell === null ? null : Math.max(
    (basis - closeLong.vwap) * 100 + (basis + closeLong.vwap) * fees.buy,
    (closeShort.vwap - entry.sell.vwap) * 100 + (closeShort.vwap + entry.sell.vwap) * fees.sell,
  ) / basis
  const netEdgePct = entryNetPct === null || exitFeesPct === null || fundingCostPct === null ? null
    : entryNetPct - exitSpreadAndImpactPct - exitFeesPct - fundingCostPct
  const result = { holdingMinutes, convergencePrice, exitSpreadAndImpactPct, exitFeesPct, fundingCostPct, failedHedgeLossPct, netEdgePct }
  return Object.values(result).every(value => value === null || Number.isFinite(value)) ? result : null
}
