import type { FundingLeg, RoundTripScenario } from './roundTrip.ts'
import type { VenueId } from '../storage/types.ts'
import type { MultiVenueFeedSnapshot, VenueInstrumentFeed } from '../venues/feedManager.ts'
import {
  venueMath, type CrossPricing, type CrossPricingInput, type ScanPricing, type VenueMath,
} from '../compute/venueMath.ts'
import { depthNotionalsFromEnv, type DepthExecutionEstimate } from './depthModel.ts'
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

// The checks below decide which prices may be used. They run before pricing and
// do not depend on the engine that does it.
interface CrossCandidate {
  comparison: RelativeValueComparison
  buyIsA: boolean
  buy: VenueInstrumentFeed | undefined
  sell: VenueInstrumentFeed | undefined
  buyFee: VenueFeeConfig | null
  sellFee: VenueFeeConfig | null
  missingBook: boolean
  depthStale: boolean
  future: boolean
  skew: boolean
  crossed: boolean
  dataFresh: boolean
}

function crossCandidate(
  comparison: RelativeValueComparison,
  feeds: ReadonlyMap<string, VenueInstrumentFeed>,
  computedAt: number,
  config: OpportunityScannerConfig,
): CrossCandidate {
  const direction = comparison.bestDirection
  const buyIsA = direction?.buyVenue === comparison.venueA
  const buy = direction ? feeds.get(buyIsA ? comparison.instrumentA : comparison.instrumentB) : undefined
  const sell = direction ? feeds.get(buyIsA ? comparison.instrumentB : comparison.instrumentA) : undefined
  const missingBook = [buy, sell].some(feed => !feed?.depth || feed.depth.instrumentId !== feed.instrument.id
    || feed.depth.venue !== feed.instrument.venue || !feed.depth.bids.length || !feed.depth.asks.length)
  const timestamps = [buy?.depth?.knownAt, sell?.depth?.knownAt, buy?.topOfBook?.observedAt, sell?.topOfBook?.observedAt]
    .filter((time): time is number => time !== undefined && Number.isFinite(time) && time > 0)
  const depthStale = timestamps.length !== 4 || computedAt - Math.min(...timestamps) > config.maxDepthAgeMs
  const future = timestamps.some(time => time > computedAt)
  const skew = Math.max(...timestamps) - Math.min(...timestamps) > (config.maxDepthSkewMs ?? 5_000)
  const crossed = [buy?.depth, sell?.depth].some(book => book &&
    Math.max(...book.bids.map(level => level.price)) > Math.min(...book.asks.map(level => level.price)))
  return {
    comparison, buyIsA, buy, sell,
    buyFee: direction ? config.fees[direction.buyVenue] : null,
    sellFee: direction ? config.fees[direction.sellVenue] : null,
    missingBook, depthStale, future, skew, crossed,
    dataFresh: comparison.executableInputs && !missingBook && !depthStale && !future && !skew && !crossed,
  }
}

function crossPricingInput({ comparison, buyIsA, buy, sell, buyFee, sellFee, dataFresh }: CrossCandidate): CrossPricingInput | null {
  if (!buy || !sell) return null
  const { funding } = comparison
  const legA: FundingLeg = { rate: funding.rateA, intervalHours: funding.intervalHoursA, nextFundingAt: funding.nextFundingAtA }
  const legB: FundingLeg = { rate: funding.rateB, intervalHours: funding.intervalHoursB, nextFundingAt: funding.nextFundingAtB }
  return {
    buy, sell, dataFresh, grossEdgePct: comparison.bestDirection?.executableSpreadPct ?? null,
    fees: { buy: buyFee?.takerFeePct ?? null, sell: sellFee?.takerFeePct ?? null },
    funding: buyIsA ? { buy: legA, sell: legB } : { buy: legB, sell: legA },
  }
}

function crossOpportunity(
  candidate: CrossCandidate,
  pricing: CrossPricing | null,
  computedAt: number,
  config: OpportunityScannerConfig,
): CrossExchangeOpportunity {
  const { comparison, buyIsA, buy, sell, buyFee, sellFee, dataFresh } = candidate
  const direction = comparison.bestDirection
  const tiers = pricing?.tiers ?? []
  const target = pricing?.target ?? null
  const totalFee = pricing?.totalFeePct ?? null
  const grossEdgePct = direction?.executableSpreadPct ?? null
  const entryNetEdgePct = pricing?.entryNetEdgePct ?? null
  const roundTrip = pricing?.roundTrip ?? null
  const riskFlags = new Set<OpportunityRiskFlag>()
  if (!comparison.executableInputs || !buy || !sell || !direction) riskFlags.add('TOP_OF_BOOK_UNUSABLE')
  if (candidate.missingBook) riskFlags.add('DEPTH_UNAVAILABLE')
  if (dataFresh && target?.sufficientLiquidity && !roundTrip) riskFlags.add('EXIT_DEPTH_INSUFFICIENT')
  if (roundTrip?.fundingCostPct === null) riskFlags.add('HOLDING_COST_UNKNOWN')
  const netEdgePct = roundTrip?.netEdgePct ?? null
  if (candidate.depthStale) riskFlags.add('DEPTH_STALE')
  if (candidate.future) riskFlags.add('FUTURE_TIMESTAMP')
  if (candidate.skew) riskFlags.add('DEPTH_TIME_SKEW')
  if (candidate.crossed) riskFlags.add('CROSSED_DEPTH')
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
  const availableDepth = pricing?.availableDepth ?? null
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
    roundTrip, entryNetEdgePct, expectedSlippagePct: pricing?.expectedSlippagePct ?? null, netEdgePct, targetNotional: config.targetNotional,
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

function fundingOpportunity(
  comparison: RelativeValueComparison, pricing: ScanPricing['funding'][number], liquidityUsd: number,
): FundingOpportunity {
  const rateA = comparison.funding.rateA, rateB = comparison.funding.rateB
  const { venueA, venueB } = comparison
  const longVenue = pricing.long === null ? null : pricing.long === 'A' ? venueA : venueB
  const shortVenue = pricing.long === null ? null : pricing.long === 'A' ? venueB : venueA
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
    fundingDifferential: pricing.differential,
    annualizedDifferentialPct: pricing.annualizedPct,
    windowMismatch: comparison.funding.windowMismatch, riskFlags: [...riskFlags],
    riskClass: riskFlags.size <= 1 ? 'MED' : 'HIGH', liquidityUsd, updatedAt: comparison.computedAt,
  }
}

function basisOpportunity(
  feed: VenueInstrumentFeed, pricing: ScanPricing['basis'][number], fairValue: number | null, liquidityUsd: number, updatedAt: number,
): BasisOpportunity {
  return {
    id: `BASIS:${feed.instrument.base}:${feed.instrument.venue}`,
    kind: 'BASIS', classification: 'THEORETICAL', asset: feed.instrument.base,
    symbol: `${feed.instrument.base}-PERP`, venue: feed.instrument.venue, midPrice: pricing.midPrice, fairValue,
    basisPct: pricing.basisPct,
    referenceExecutable: false, riskFlags: ['REFERENCE_NOT_EXECUTABLE'], riskClass: 'HIGH',
    liquidityUsd, updatedAt,
  }
}

export function scanOpportunities(
  relative: RelativeValueSnapshot,
  feeds: MultiVenueFeedSnapshot,
  config: OpportunityScannerConfig = opportunityScannerConfigFromEnv({}),
  math: VenueMath = venueMath(),
): OpportunityScanSnapshot {
  const { comparisons, computedAt } = relative
  const mappedFeeds = feedMap(feeds)
  const candidates = comparisons.map((comparison) => crossCandidate(comparison, mappedFeeds, computedAt, config))
  const inputs = candidates.map(crossPricingInput)
  const marketKey = (asset: string, quote: string, settle: string) => `${asset}|${quote}|${settle}`
  const references = new Map(relative.fairValues.map((fair) => [marketKey(fair.asset, fair.quote, fair.settle), fair]))
  const perpetuals = feeds.feeds.filter((feed) => feed.instrument.marketType === 'PERPETUAL').map((feed) => {
    const { base, quote, settle, venue } = feed.instrument
    const reference = references.get(marketKey(base, quote, settle))
    return {
      feed, bid: feed.topOfBook?.bid ?? null, ask: feed.topOfBook?.ask ?? null,
      contributes: reference?.contributingVenues.includes(venue) ?? false, fairValue: reference?.price ?? null,
    }
  })
  const pricing = math.scan({
    computedAt, holdingMinutes: config.holdingMinutes ?? 60, notionals: config.notionals, targetNotional: config.targetNotional,
    cross: inputs.filter((input) => input !== null),
    funding: comparisons.map(({ funding }) => ({ differential: funding.differential, annualizedPct: funding.annualizedDifferentialPct })),
    basis: perpetuals,
  })
  const crossPrices = pricing.cross.values()
  const unsorted = candidates.map((candidate, i) =>
    crossOpportunity(candidate, inputs[i] && crossPrices.next().value!, computedAt, config))
  const crossExchange = [...unsorted]
    .sort((a, b) => (b.netEdgePct ?? Number.NEGATIVE_INFINITY) - (a.netEdgePct ?? Number.NEGATIVE_INFINITY) || a.id.localeCompare(b.id))
  const funding = comparisons.map((comparison, i) => fundingOpportunity(comparison, pricing.funding[i], unsorted[i].liquidityUsd))
    .sort((a, b) => (b.annualizedDifferentialPct ?? Number.NEGATIVE_INFINITY) - (a.annualizedDifferentialPct ?? Number.NEGATIVE_INFINITY) || a.id.localeCompare(b.id))
  // Later rows win, so the order of crossExchange matters when a venue has several pairs.
  const liquidity = new Map(crossExchange.flatMap((row) =>
    [row.venueA, row.venueB].map((venue) => [`${row.asset}:${venue}`, row.liquidityUsd] as const)))
  const basis = perpetuals.map(({ feed, fairValue }, i) => basisOpportunity(feed, pricing.basis[i], fairValue,
    liquidity.get(`${feed.instrument.base}:${feed.instrument.venue}`) ?? 0, computedAt)).sort((a, b) => a.id.localeCompare(b.id))
  return {
    computedAt,
    stale: relative.stale,
    coverage: {
      relativePairs: comparisons.length, crossExchange: crossExchange.length,
      actionable: crossExchange.filter((row) => row.classification === 'ACTIONABLE').length,
      funding: funding.length, basis: basis.length,
    },
    crossExchange, funding, basis,
  }
}
