import type { VenueId } from '../storage/types.ts'
import type { MultiVenueFeedSnapshot, VenueInstrumentFeed } from '../venues/feedManager.ts'
import { depthNotionalsFromEnv, estimateDepthExecution, type DepthExecutionEstimate } from './depthModel.ts'
import type { RelativeValueComparison, RelativeValueSnapshot } from './relativeValue.ts'

export type OpportunityRiskFlag =
  | 'FEE_UNKNOWN'
  | 'TOP_OF_BOOK_UNUSABLE'
  | 'DEPTH_UNAVAILABLE'
  | 'DEPTH_STALE'
  | 'INSUFFICIENT_LIQUIDITY'
  | 'NON_POSITIVE_NET_EDGE'
  | 'QUOTE_ASSET_MISMATCH'
  | 'SETTLE_ASSET_MISMATCH'
  | 'FUNDING_WINDOW_MISMATCH'
  | 'FUNDING_UNAVAILABLE'
  | 'EXIT_COST_NOT_MODELED'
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
  const minimumNetEdgePct = Number(env.OPPORTUNITY_MIN_NET_EDGE_PCT ?? 0)
  return {
    notionals: notionals.includes(targetNotional) ? notionals : [...notionals, targetNotional].sort((a, b) => a - b),
    targetNotional,
    maxDepthAgeMs: Number.isFinite(maxDepthAgeMs) && maxDepthAgeMs > 0 ? maxDepthAgeMs : 90_000,
    minimumNetEdgePct: Number.isFinite(minimumNetEdgePct) ? minimumNetEdgePct : 0,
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
    const sellEstimate = estimateDepthExecution(sell.instrument, sell.depth, 'SELL', notional)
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
  const buy = direction ? [...feeds.values()].find((feed) => feed.instrument.venue === direction.buyVenue && [comparison.instrumentA, comparison.instrumentB].includes(feed.instrument.id)) : undefined
  const sell = direction ? [...feeds.values()].find((feed) => feed.instrument.venue === direction.sellVenue && [comparison.instrumentA, comparison.instrumentB].includes(feed.instrument.id)) : undefined
  const tiers = buy && sell ? depthTiers(buy, sell, config) : []
  const target = tiers.find((tier) => tier.notional === config.targetNotional) ?? null
  const buyFee = direction ? config.fees[direction.buyVenue] : null
  const sellFee = direction ? config.fees[direction.sellVenue] : null
  const totalFee = buyFee?.takerFeePct !== null && buyFee?.takerFeePct !== undefined
    && sellFee?.takerFeePct !== null && sellFee?.takerFeePct !== undefined
    ? buyFee.takerFeePct + sellFee.takerFeePct : null
  const grossEdgePct = direction?.executableSpreadPct ?? null
  const slippage = target?.totalSlippagePct ?? null
  const netEdgePct = grossEdgePct !== null && totalFee !== null && slippage !== null ? grossEdgePct - totalFee - slippage : null
  const riskFlags = new Set<OpportunityRiskFlag>()
  if (!comparison.executableInputs || !buy || !sell || !direction) riskFlags.add('TOP_OF_BOOK_UNUSABLE')
  if (!buy?.depth || !sell?.depth) riskFlags.add('DEPTH_UNAVAILABLE')
  const depthStale = !buy?.depth || !sell?.depth
    || computedAt - buy.depth.knownAt > config.maxDepthAgeMs || computedAt - sell.depth.knownAt > config.maxDepthAgeMs
  if (depthStale) riskFlags.add('DEPTH_STALE')
  if (!target?.sufficientLiquidity) riskFlags.add('INSUFFICIENT_LIQUIDITY')
  if (totalFee === null) riskFlags.add('FEE_UNKNOWN')
  if (netEdgePct !== null && netEdgePct <= config.minimumNetEdgePct) riskFlags.add('NON_POSITIVE_NET_EDGE')
  if (comparison.quality.issues.includes('QUOTE_ASSET_MISMATCH')) riskFlags.add('QUOTE_ASSET_MISMATCH')
  if (comparison.quality.issues.includes('SETTLE_ASSET_MISMATCH')) riskFlags.add('SETTLE_ASSET_MISMATCH')
  if (comparison.quality.issues.includes('FUTURE_TIMESTAMP')) riskFlags.add('FUTURE_TIMESTAMP')
  if (comparison.funding.windowMismatch === true) riskFlags.add('FUNDING_WINDOW_MISMATCH')
  if (comparison.funding.rateA === null || comparison.funding.rateB === null) riskFlags.add('FUNDING_UNAVAILABLE')
  const classification = comparison.executableInputs && !depthStale && target?.sufficientLiquidity === true
    && totalFee !== null && netEdgePct !== null && netEdgePct > config.minimumNetEdgePct
    ? 'ACTIONABLE' as const : 'THEORETICAL' as const
  const buyIsA = direction?.buyVenue === comparison.venueA
  const fundingBuy = buyIsA ? comparison.funding.rateA : comparison.funding.rateB
  const fundingSell = buyIsA ? comparison.funding.rateB : comparison.funding.rateA
  const nextBuy = buyIsA ? comparison.funding.nextFundingAtA : comparison.funding.nextFundingAtB
  const nextSell = buyIsA ? comparison.funding.nextFundingAtB : comparison.funding.nextFundingAtA
  const availableDepth = target ? Math.min(target.buy.capacityNotional, target.sell.capacityNotional) : null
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
    expectedSlippagePct: slippage, netEdgePct, targetNotional: config.targetNotional,
    availableDepth, depth: tiers,
    funding: {
      buyRate: fundingBuy, sellRate: fundingSell,
      differential: fundingBuy !== null && fundingSell !== null ? fundingSell - fundingBuy : null,
      buyNextFundingAt: nextBuy, sellNextFundingAt: nextSell, windowMismatch: comparison.funding.windowMismatch,
    },
    quoteAgeMs: {
      buy: buyIsA ? comparison.quoteAgeMs.venueA : comparison.quoteAgeMs.venueB,
      sell: buyIsA ? comparison.quoteAgeMs.venueB : comparison.quoteAgeMs.venueA,
    },
    dataFresh: comparison.executableInputs && !depthStale,
    riskFlags: flags, quality: comparison.quality,
    liquidityUsd: availableDepth ?? 0,
    riskClass: classification === 'ACTIONABLE' && flags.length === 0 ? 'LOW' : flags.length <= 2 ? 'MED' : 'HIGH',
    updatedAt: computedAt,
  }
}

function fundingOpportunity(comparison: RelativeValueComparison, cross: CrossExchangeOpportunity): FundingOpportunity {
  const rateA = comparison.funding.rateA, rateB = comparison.funding.rateB
  const longVenue = rateA === null || rateB === null ? null : rateA <= rateB ? comparison.venueA : comparison.venueB
  const shortVenue = rateA === null || rateB === null ? null : rateA <= rateB ? comparison.venueB : comparison.venueA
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
    fundingDifferential: rateA !== null && rateB !== null ? Math.abs(rateB - rateA) : null,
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
    const midPrice = bid !== null && ask !== null && bid > 0 && ask > 0 ? (bid + ask) / 2 : null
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
    .sort((a, b) => (b.fundingDifferential ?? Number.NEGATIVE_INFINITY) - (a.fundingDifferential ?? Number.NEGATIVE_INFINITY) || a.id.localeCompare(b.id))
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
