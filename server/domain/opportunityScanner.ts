import { estimateRoundTrip, type RoundTripScenario } from './roundTrip.ts'
import type { VenueId } from '../storage/types.ts'
import type { MultiVenueFeedSnapshot, VenueInstrumentFeed } from '../venues/feedManager.ts'
import { depthNotionalsFromEnv, estimateDepthExecution, type DepthExecutionEstimate } from './depthModel.ts'
import type { RelativeValueComparison, RelativeValueSnapshot } from './relativeValue.ts'

export type OpportunityRiskFlag =
  | 'FEE_UNKNOWN'
  | 'TOP_OF_BOOK_UNUSABLE'
  | 'DEPTH_UNAVAILABLE'
  | 'DEPTH_STALE'
  | 'DEPTH_TIME_SKEW'
  | 'CROSSED_DEPTH'
  | 'INSUFFICIENT_LIQUIDITY'
  | 'NON_POSITIVE_NET_EDGE'
  | 'QUOTE_ASSET_MISMATCH'
  | 'SETTLE_ASSET_MISMATCH'
  | 'FUNDING_WINDOW_MISMATCH'
  | 'FUNDING_UNAVAILABLE'
  | 'EXIT_COST_NOT_MODELED'
  | 'EXIT_DEPTH_INSUFFICIENT'
  | 'HOLDING_COST_UNKNOWN'
  | 'REFERENCE_NOT_EXECUTABLE'
  | 'FUTURE_TIMESTAMP'

export interface VenueFeeConfig {
  takerFeePct: number | null
  source: 'ENV_OVERRIDE' | 'UNKNOWN'
}

export type OpportunityFeeConfig = Record<VenueId, VenueFeeConfig>

export interface OpportunityScannerConfig {
  notionals: number[]
  targetNotional: number
  maxDepthAgeMs: number
  maxDepthSkewMs?: number
  holdingMinutes?: number
  minimumNetEdgePct: number
  fees: OpportunityFeeConfig
}

export interface OpportunityDepthTier {
  notional: number
  buy: DepthExecutionEstimate
  sell: DepthExecutionEstimate
  sufficientLiquidity: boolean
  totalSlippagePct: number | null
}

export interface CrossExchangeOpportunity {
  id: string
  kind: 'CROSS_EXCHANGE'
  classification: 'THEORETICAL' | 'ACTIONABLE'
  asset: string
  symbol: string
  venueA: VenueId
  venueB: VenueId
  direction: { buyVenue: VenueId; sellVenue: VenueId }
  entry: { buyAsk: number | null; sellBid: number | null }
  rawBasisPct: number | null
  grossEdgePct: number | null
  feePct: { buy: number | null; sell: number | null; total: number | null; source: Record<VenueId, VenueFeeConfig['source']> }
  roundTrip: RoundTripScenario | null
  entryNetEdgePct: number | null
  expectedSlippagePct: number | null
  netEdgePct: number | null
  targetNotional: number
  availableDepth: number | null
  depth: OpportunityDepthTier[]
  funding: {
    buyRate: number | null
    sellRate: number | null
    differential: number | null
    buyNextFundingAt: number | null
    sellNextFundingAt: number | null
    windowMismatch: boolean | null
  }
  quoteAgeMs: { buy: number | null; sell: number | null }
  dataFresh: boolean
  riskFlags: OpportunityRiskFlag[]
  quality: RelativeValueComparison['quality']
  liquidityUsd: number
  riskClass: 'LOW' | 'MED' | 'HIGH'
  updatedAt: number
}

export interface FundingOpportunity {
  id: string
  kind: 'FUNDING'
  classification: 'THEORETICAL'
  asset: string
  symbol: string
  longVenue: VenueId | null
  shortVenue: VenueId | null
  fundingByVenue: Partial<Record<VenueId, number | null>>
  intervalHoursByVenue: Partial<Record<VenueId, number | null>>
  nextFundingAtByVenue: Partial<Record<VenueId, number | null>>
  fundingDifferential: number | null
  annualizedDifferentialPct: number | null
  windowMismatch: boolean | null
  riskFlags: OpportunityRiskFlag[]
  riskClass: 'MED' | 'HIGH'
  liquidityUsd: number
  updatedAt: number
}

export interface BasisOpportunity {
  id: string
  kind: 'BASIS'
  classification: 'THEORETICAL'
  asset: string
  symbol: string
  venue: VenueId
  midPrice: number | null
  fairValue: number | null
  basisPct: number | null
  referenceExecutable: false
  riskFlags: OpportunityRiskFlag[]
  riskClass: 'HIGH'
  liquidityUsd: number
  updatedAt: number
}

export interface OpportunityScanSnapshot {
  computedAt: number
  stale: boolean
  coverage: {
    relativePairs: number
    crossExchange: number
    actionable: number
    funding: number
    basis: number
  }
  crossExchange: CrossExchangeOpportunity[]
  funding: FundingOpportunity[]
  basis: BasisOpportunity[]
}

const venues: VenueId[] = ['BINANCE', 'OKX', 'BYBIT', 'HYPERLIQUID']

const feeFromEnv = (venue: VenueId, env: NodeJS.ProcessEnv): VenueFeeConfig => {
  const raw = env[`VENUE_TAKER_FEE_BPS_${venue}`]
  if (raw === undefined || raw.trim() === '') return { takerFeePct: null, source: 'UNKNOWN' }
  const bps = Number(raw)
  return Number.isFinite(bps) && bps >= 0 && bps <= 1_000
    ? { takerFeePct: bps / 100, source: 'ENV_OVERRIDE' }
    : { takerFeePct: null, source: 'UNKNOWN' }
}

export function opportunityScannerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): OpportunityScannerConfig {
  const notionals = depthNotionalsFromEnv(env)
  const requestedTarget = Number(env.OPPORTUNITY_TARGET_NOTIONAL_USD ?? 10_000)
  const targetNotional = Number.isFinite(requestedTarget) && requestedTarget > 0 ? requestedTarget : 10_000
  const maxDepthAgeMs = Number(env.OPPORTUNITY_MAX_DEPTH_AGE_MS ?? 90_000)
  const maxDepthSkewMs = Number(env.OPPORTUNITY_MAX_DEPTH_SKEW_MS ?? 5_000)
  const holdingMinutes = Number(env.OPPORTUNITY_HOLDING_MINUTES ?? 60)
  if (!Number.isSafeInteger(holdingMinutes) || holdingMinutes < 0 || holdingMinutes > 10080) {
    throw new Error('OPPORTUNITY_HOLDING_MINUTES must be an integer from 0 to 10080')
  }
  const minimumNetEdgePct = Number(env.OPPORTUNITY_MIN_NET_EDGE_PCT ?? 0)
  return {
    notionals: notionals.includes(targetNotional) ? notionals : [...notionals, targetNotional].sort((a, b) => a - b),
    targetNotional,
    maxDepthAgeMs: Number.isFinite(maxDepthAgeMs) && maxDepthAgeMs > 0 ? maxDepthAgeMs : 90_000,
    maxDepthSkewMs: Number.isFinite(maxDepthSkewMs) && maxDepthSkewMs >= 0 ? maxDepthSkewMs : 5_000,
    holdingMinutes,
    minimumNetEdgePct: Number.isFinite(minimumNetEdgePct) ? Math.max(0, minimumNetEdgePct) : 0,
    fees: Object.fromEntries(venues.map((venue) => [venue, feeFromEnv(venue, env)])) as OpportunityFeeConfig,
  }
}

const feedMap = (snapshot: MultiVenueFeedSnapshot) => new Map(snapshot.feeds.map((feed) => [feed.instrument.id, feed]))

function depthTiers(
  buy: VenueInstrumentFeed,
  sell: VenueInstrumentFeed,
  config: OpportunityScannerConfig,
): OpportunityDepthTier[] {
  return config.notionals.map((notional) => {
    const buyEstimate = estimateDepthExecution(buy.instrument, buy.depth, 'BUY', notional)
    const sellEstimate = estimateDepthExecution(sell.instrument, sell.depth, 'SELL', notional, buyEstimate.baseQuantity)
    return {
      notional,
      buy: buyEstimate,
      sell: sellEstimate,
      sufficientLiquidity: buyEstimate.sufficientLiquidity && sellEstimate.sufficientLiquidity,
      totalSlippagePct: buyEstimate.slippagePct === null || sellEstimate.slippagePct === null
        ? null : buyEstimate.slippagePct + sellEstimate.slippagePct,
    }
  })
}

function crossOpportunity(
  comparison: RelativeValueComparison,
  feeds: ReadonlyMap<string, VenueInstrumentFeed>,
  computedAt: number,
  config: OpportunityScannerConfig,
): CrossExchangeOpportunity {
  const direction = comparison.bestDirection
  const buyIsA = direction?.buyVenue === comparison.venueA
  const buy = direction ? feeds.get(buyIsA ? comparison.instrumentA : comparison.instrumentB) : undefined
  const sell = direction ? feeds.get(buyIsA ? comparison.instrumentB : comparison.instrumentA) : undefined
  const tiers = buy && sell ? depthTiers(buy, sell, config) : []
  const target = tiers.find((tier) => tier.notional === config.targetNotional) ?? null
  const buyFee = direction ? config.fees[direction.buyVenue] : null
  const sellFee = direction ? config.fees[direction.sellVenue] : null
  const priceRatio = target?.sufficientLiquidity && target.sell.vwap && target.buy.vwap
    ? target.sell.vwap / target.buy.vwap : null
  const totalFee = priceRatio !== null && buyFee?.takerFeePct !== null && buyFee?.takerFeePct !== undefined
    && sellFee?.takerFeePct !== null && sellFee?.takerFeePct !== undefined
    ? buyFee.takerFeePct + sellFee.takerFeePct * priceRatio : null
  const grossEdgePct = direction?.executableSpreadPct ?? null
  const executionEdgePct = priceRatio !== null && Number.isFinite(priceRatio) ? (priceRatio - 1) * 100 : null
  const slippage = grossEdgePct === null || executionEdgePct === null ? null : Math.max(0, grossEdgePct - executionEdgePct)
  const riskFlags = new Set<OpportunityRiskFlag>()
  if (!comparison.executableInputs || !buy || !sell || !direction) riskFlags.add('TOP_OF_BOOK_UNUSABLE')
  const missingBook = [buy, sell].some(feed => !feed?.depth || feed.depth.instrumentId !== feed.instrument.id
    || feed.depth.venue !== feed.instrument.venue || !feed.depth.bids.length || !feed.depth.asks.length)
  if (missingBook) riskFlags.add('DEPTH_UNAVAILABLE')
  const timestamps = [buy?.depth?.knownAt, sell?.depth?.knownAt, buy?.topOfBook?.observedAt, sell?.topOfBook?.observedAt]
    .filter((time): time is number => time !== undefined && Number.isFinite(time) && time > 0)
  const depthStale = timestamps.length !== 4 || computedAt - Math.min(...timestamps) > config.maxDepthAgeMs
  const future = timestamps.some(time => time > computedAt)
  const skew = Math.max(...timestamps) - Math.min(...timestamps) > (config.maxDepthSkewMs ?? 5_000)
  const crossed = [buy?.depth, sell?.depth].some(book => book &&
    Math.max(...book.bids.map(level => level.price)) > Math.min(...book.asks.map(level => level.price)))
  const dataFresh = comparison.executableInputs && !missingBook && !depthStale && !future && !skew && !crossed
  const entryNetEdgePct = dataFresh && executionEdgePct !== null && totalFee !== null ? executionEdgePct - totalFee : null
  const roundTrip = dataFresh && buy && sell && target?.sufficientLiquidity
    ? estimateRoundTrip(buy, sell, target, { buy: buyFee?.takerFeePct ?? null, sell: sellFee?.takerFeePct ?? null },
      entryNetEdgePct, comparison, computedAt, config.holdingMinutes ?? 60)
    : null
  if (dataFresh && target?.sufficientLiquidity && !roundTrip) riskFlags.add('EXIT_DEPTH_INSUFFICIENT')
  if (roundTrip?.fundingCostPct === null) riskFlags.add('HOLDING_COST_UNKNOWN')
  const netEdgePct = roundTrip?.netEdgePct ?? null
  if (depthStale) riskFlags.add('DEPTH_STALE')
  if (future) riskFlags.add('FUTURE_TIMESTAMP')
  if (skew) riskFlags.add('DEPTH_TIME_SKEW')
  if (crossed) riskFlags.add('CROSSED_DEPTH')
  if (!target?.sufficientLiquidity) riskFlags.add('INSUFFICIENT_LIQUIDITY')
  if (buyFee?.takerFeePct == null || sellFee?.takerFeePct == null) riskFlags.add('FEE_UNKNOWN')
  if (netEdgePct !== null && netEdgePct <= config.minimumNetEdgePct) riskFlags.add('NON_POSITIVE_NET_EDGE')
  if (comparison.quality.issues.includes('QUOTE_ASSET_MISMATCH')) riskFlags.add('QUOTE_ASSET_MISMATCH')
  if (comparison.quality.issues.includes('SETTLE_ASSET_MISMATCH')) riskFlags.add('SETTLE_ASSET_MISMATCH')
  if (comparison.quality.issues.includes('FUTURE_TIMESTAMP')) riskFlags.add('FUTURE_TIMESTAMP')
  if (comparison.funding.windowMismatch === true) riskFlags.add('FUNDING_WINDOW_MISMATCH')
  if (comparison.funding.rateA === null || comparison.funding.rateB === null) riskFlags.add('FUNDING_UNAVAILABLE')
  const classification = dataFresh && grossEdgePct !== null && grossEdgePct > 0 && target?.sufficientLiquidity === true
    && totalFee !== null && netEdgePct !== null && netEdgePct > Math.max(0, config.minimumNetEdgePct)
    ? 'ACTIONABLE' as const : 'THEORETICAL' as const
  const fundingBuy = buyIsA ? comparison.funding.rateA : comparison.funding.rateB
  const fundingSell = buyIsA ? comparison.funding.rateB : comparison.funding.rateA
  const nextBuy = buyIsA ? comparison.funding.nextFundingAtA : comparison.funding.nextFundingAtB
  const nextSell = buyIsA ? comparison.funding.nextFundingAtB : comparison.funding.nextFundingAtA
  const availableDepth = target && buy && Number.isFinite(target.sell.capacityBase)
    ? estimateDepthExecution(buy.instrument, buy.depth, 'BUY', config.targetNotional, target.sell.capacityBase).executedNotional
    : null
  const flags = [...riskFlags]
  return {
    id: `CROSS:${comparison.id}`,
    kind: 'CROSS_EXCHANGE', classification, asset: comparison.asset, symbol: `${comparison.asset}-PERP`,
    venueA: comparison.venueA, venueB: comparison.venueB,
    direction: { buyVenue: direction?.buyVenue ?? comparison.venueA, sellVenue: direction?.sellVenue ?? comparison.venueB },
    entry: { buyAsk: direction?.buyAsk ?? null, sellBid: direction?.sellBid ?? null },
    rawBasisPct: comparison.rawMidSpreadPct, grossEdgePct,
    feePct: {
      buy: buyFee?.takerFeePct ?? null, sell: sellFee?.takerFeePct ?? null, total: totalFee,
      source: Object.fromEntries(venues.map((venue) => [venue, config.fees[venue].source])) as Record<VenueId, VenueFeeConfig['source']>,
    },
    roundTrip, entryNetEdgePct, expectedSlippagePct: slippage, netEdgePct, targetNotional: config.targetNotional,
    availableDepth, depth: tiers,
    funding: {
      buyRate: fundingBuy, sellRate: fundingSell,
      differential: comparison.funding.differential !== null && fundingBuy !== null && fundingSell !== null ? fundingSell - fundingBuy : null,
      buyNextFundingAt: nextBuy, sellNextFundingAt: nextSell, windowMismatch: comparison.funding.windowMismatch,
    },
    quoteAgeMs: {
      buy: buyIsA ? comparison.quoteAgeMs.venueA : comparison.quoteAgeMs.venueB,
      sell: buyIsA ? comparison.quoteAgeMs.venueB : comparison.quoteAgeMs.venueA,
    },
    dataFresh,
    riskFlags: flags, quality: comparison.quality,
    liquidityUsd: availableDepth ?? 0,
    riskClass: classification === 'ACTIONABLE' && flags.length === 0 ? 'LOW' : flags.length <= 2 ? 'MED' : 'HIGH',
    updatedAt: computedAt,
  }
}

function fundingOpportunity(comparison: RelativeValueComparison, cross: CrossExchangeOpportunity): FundingOpportunity {
  const rateA = comparison.funding.rateA, rateB = comparison.funding.rateB
  const difference = comparison.funding.differential
  const longVenue = !difference ? null : difference > 0 ? comparison.venueA : comparison.venueB
  const shortVenue = !difference ? null : difference > 0 ? comparison.venueB : comparison.venueA
  const riskFlags = new Set<OpportunityRiskFlag>(['EXIT_COST_NOT_MODELED'])
  if (rateA === null || rateB === null) riskFlags.add('FUNDING_UNAVAILABLE')
  if (comparison.funding.windowMismatch !== false) riskFlags.add('FUNDING_WINDOW_MISMATCH')
  if (!comparison.executableInputs) riskFlags.add('TOP_OF_BOOK_UNUSABLE')
  return {
    id: `FUNDING:${comparison.id}`, kind: 'FUNDING', classification: 'THEORETICAL',
    asset: comparison.asset, symbol: `${comparison.asset}-PERP`, longVenue, shortVenue,
    fundingByVenue: { [comparison.venueA]: rateA, [comparison.venueB]: rateB },
    intervalHoursByVenue: { [comparison.venueA]: comparison.funding.intervalHoursA, [comparison.venueB]: comparison.funding.intervalHoursB },
    nextFundingAtByVenue: { [comparison.venueA]: comparison.funding.nextFundingAtA, [comparison.venueB]: comparison.funding.nextFundingAtB },
    fundingDifferential: comparison.funding.differential === null ? null : Math.abs(comparison.funding.differential),
    annualizedDifferentialPct: comparison.funding.annualizedDifferentialPct === null ? null : Math.abs(comparison.funding.annualizedDifferentialPct),
    windowMismatch: comparison.funding.windowMismatch, riskFlags: [...riskFlags],
    riskClass: riskFlags.size <= 1 ? 'MED' : 'HIGH', liquidityUsd: cross.availableDepth ?? 0, updatedAt: comparison.computedAt,
  }
}

function basisOpportunities(
  relative: RelativeValueSnapshot,
  feeds: MultiVenueFeedSnapshot,
  cross: CrossExchangeOpportunity[],
): BasisOpportunity[] {
  const liquidity = new Map(cross.flatMap((row) => [[`${row.asset}:${row.venueA}`, row.liquidityUsd] as const, [`${row.asset}:${row.venueB}`, row.liquidityUsd] as const]))
  const rows = feeds.feeds.filter((feed) => feed.instrument.marketType === 'PERPETUAL').map((feed): BasisOpportunity => {
    const reference = relative.fairValues.find((fair) => fair.asset === feed.instrument.base
      && fair.quote === feed.instrument.quote && fair.settle === feed.instrument.settle)
    const bid = feed.topOfBook?.bid ?? null, ask = feed.topOfBook?.ask ?? null
    const midPrice = reference?.contributingVenues.includes(feed.instrument.venue) && bid !== null && ask !== null ? (bid + ask) / 2 : null
    const fairValue = reference?.price ?? null
    return {
      id: `BASIS:${feed.instrument.base}:${feed.instrument.venue}`,
      kind: 'BASIS', classification: 'THEORETICAL', asset: feed.instrument.base,
      symbol: `${feed.instrument.base}-PERP`, venue: feed.instrument.venue, midPrice, fairValue,
      basisPct: midPrice !== null && fairValue !== null && fairValue > 0 ? (midPrice - fairValue) / fairValue * 100 : null,
      referenceExecutable: false, riskFlags: ['REFERENCE_NOT_EXECUTABLE'], riskClass: 'HIGH',
      liquidityUsd: liquidity.get(`${feed.instrument.base}:${feed.instrument.venue}`) ?? 0,
      updatedAt: relative.computedAt,
    }
  })
  return rows.sort((a, b) => a.id.localeCompare(b.id))
}

export function scanOpportunities(
  relative: RelativeValueSnapshot,
  feeds: MultiVenueFeedSnapshot,
  config: OpportunityScannerConfig = opportunityScannerConfigFromEnv({}),
): OpportunityScanSnapshot {
  const mappedFeeds = feedMap(feeds)
  const crossExchange = relative.comparisons.map((comparison) => crossOpportunity(comparison, mappedFeeds, relative.computedAt, config))
    .sort((a, b) => (b.netEdgePct ?? Number.NEGATIVE_INFINITY) - (a.netEdgePct ?? Number.NEGATIVE_INFINITY) || a.id.localeCompare(b.id))
  const funding = relative.comparisons.map((comparison) => fundingOpportunity(comparison, crossExchange.find((row) => row.id === `CROSS:${comparison.id}`)!))
    .sort((a, b) => (b.annualizedDifferentialPct ?? Number.NEGATIVE_INFINITY) - (a.annualizedDifferentialPct ?? Number.NEGATIVE_INFINITY) || a.id.localeCompare(b.id))
  const basis = basisOpportunities(relative, feeds, crossExchange)
  return {
    computedAt: relative.computedAt,
    stale: relative.stale,
    coverage: {
      relativePairs: relative.comparisons.length, crossExchange: crossExchange.length,
      actionable: crossExchange.filter((row) => row.classification === 'ACTIONABLE').length,
      funding: funding.length, basis: basis.length,
    },
    crossExchange, funding, basis,
  }
}
