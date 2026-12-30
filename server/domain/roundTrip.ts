import type { VenueInstrumentFeed } from '../venues/feedManager.ts'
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

export interface FundingLeg {
  rate: number | null
  intervalHours: number | null
  nextFundingAt: number | null
}

// All percentage points are relative to the long entry's filled notional.
// At most one announced funding payment per venue can be estimated.
function fundingPayment({ rate, nextFundingAt: next, intervalHours: interval }: FundingLeg, now: number, end: number) {
  if (end === now) return 0
  if (next === null || !Number.isFinite(next) || next <= now) return null
  if (next > end) return 0
  if (interval === null || !(interval > 0) || next + interval * 3_600_000 <= end) return null
  return rate
}

export function estimateRoundTrip(
  buy: VenueInstrumentFeed, sell: VenueInstrumentFeed, entry: OpportunityDepthTier,
  fees: { buy: number | null; sell: number | null }, entryNetPct: number | null,
  funding: { buy: FundingLeg; sell: FundingLeg }, now: number, holdingMinutes: number,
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

  const end = now + holdingMinutes * 60_000
  const longPayment = fundingPayment(funding.buy, now, end)
  const shortPayment = fundingPayment(funding.sell, now, end)
  const fundingCostPct = longPayment === null || shortPayment === null ? null
    : ((longPayment - shortPayment) * convergencePrice / basis) * 100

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
