import { estimateDepthExecution, type DepthExecutionEstimate, type DepthSide } from '../domain/depthModel.ts'
import type { OpportunityDepthTier } from '../domain/opportunityScanner.ts'
import { estimateRoundTrip, type FundingLeg, type RoundTripScenario } from '../domain/roundTrip.ts'
import { median } from '../domain/statistics.ts'
import type { VenueInstrumentFeed } from '../venues/feedManager.ts'
import type { NormalizedDepthLevel } from '../venues/types.ts'
import { venueCore, type VenueCore } from './venueCore.ts'

export interface RelativeFeedInput {
  bid: number | null
  ask: number | null
  observedAt: number | null
  /** The quote belongs to this instrument and venue. */
  identified: boolean
  connected: boolean
  /** Index of the base, quote and settle combination. */
  market: number
  funding: FundingLeg
}

export interface RelativeBatch {
  computedAt: number
  maxQuoteAgeMs: number
  maxFundingTimeSkewMs: number
  marketCount: number
  feeds: RelativeFeedInput[]
  pairs: [number, number][]
}

export interface SpreadPricing {
  rawSpread: number | null
  executableSpreadPct: number | null
}

export interface PairPricing {
  rawMidSpread: number | null
  rawMidSpreadPct: number | null
  basisToFairPct: [number | null, number | null]
  /** Buy the first and sell the second leg, then the reverse. */
  directions: [SpreadPricing, SpreadPricing]
  fundingDifferential: number | null
  annualizedFundingPct: [number | null, number | null]
  annualizedDifferentialPct: number | null
  windowMismatch: boolean | null
}

export interface RelativePricing {
  mids: (number | null)[]
  /** Feeds that contribute to their market's fair value. */
  contributes: boolean[]
  fairValues: (number | null)[]
  pairs: PairPricing[]
}

export interface CrossPricingInput {
  buy: VenueInstrumentFeed
  sell: VenueInstrumentFeed
  fees: { buy: number | null; sell: number | null }
  funding: { buy: FundingLeg; sell: FundingLeg }
  grossEdgePct: number | null
  /** Set by the scanner's timestamp and book checks. Net edges need it. */
  dataFresh: boolean
}

export interface ScanBatch {
  computedAt: number
  holdingMinutes: number
  notionals: number[]
  targetNotional: number
  cross: CrossPricingInput[]
  funding: { differential: number | null; annualizedPct: number | null }[]
  basis: { bid: number | null; ask: number | null; contributes: boolean; fairValue: number | null }[]
}

export interface CrossPricing {
  tiers: OpportunityDepthTier[]
  target: OpportunityDepthTier | null
  totalFeePct: number | null
  expectedSlippagePct: number | null
  entryNetEdgePct: number | null
  availableDepth: number | null
  roundTrip: RoundTripScenario | null
}

export interface ScanPricing {
  cross: CrossPricing[]
  /** `long` names the leg that receives the differential when held long. */
  funding: { long: 'A' | 'B' | null; differential: number | null; annualizedPct: number | null }[]
  basis: { midPrice: number | null; basisPct: number | null }[]
}

/** Prices only. Freshness, risk flags and classification stay in the domain modules. */
export interface VenueMath {
  readonly engine: 'ts' | 'rust-wasm'
  relative(batch: RelativeBatch): RelativePricing
  scan(batch: ScanBatch): ScanPricing
}

const pct = (numerator: number, denominator: number): number | null => denominator > 0 ? numerator / denominator * 100 : null

function midpoint({ bid, ask, observedAt, identified }: RelativeFeedInput): number | null {
  if (!identified || observedAt === null || !Number.isFinite(observedAt) || observedAt <= 0) return null
  return bid !== null && ask !== null && bid > 0 && ask >= bid && Number.isFinite(bid + ask) ? (bid + ask) / 2 : null
}

function spread(buyAsk: number | null, sellBid: number | null): SpreadPricing {
  const rawSpread = buyAsk !== null && sellBid !== null ? sellBid - buyAsk : null
  return { rawSpread, executableSpreadPct: rawSpread === null || buyAsk === null ? null : pct(rawSpread, buyAsk) }
}

const annualized = ({ rate, intervalHours }: FundingLeg): number | null =>
  rate !== null && intervalHours !== null && intervalHours > 0 ? rate * (24 / intervalHours) * 365 * 100 : null

function fundingWindowMismatch(a: FundingLeg, b: FundingLeg, maxSkewMs: number): boolean | null {
  if (a.intervalHours === null || b.intervalHours === null) return null
  if (![a.intervalHours, b.intervalHours].every(value => Number.isFinite(value) && value > 0)) return null
  if (a.intervalHours !== b.intervalHours) return true
  if (a.nextFundingAt === null || b.nextFundingAt === null || !Number.isFinite(a.nextFundingAt) || !Number.isFinite(b.nextFundingAt)) return null
  return Math.abs(a.nextFundingAt - b.nextFundingAt) > maxSkewMs
}

function priceCross(input: CrossPricingInput, batch: ScanBatch): CrossPricing {
  const { buy, sell, fees, dataFresh, grossEdgePct } = input
  const tiers = batch.notionals.map((notional): OpportunityDepthTier => {
    const buyEstimate = estimateDepthExecution(buy.instrument, buy.depth, 'BUY', notional)
    const sellEstimate = estimateDepthExecution(sell.instrument, sell.depth, 'SELL', notional, buyEstimate.baseQuantity)
    return depthTier(notional, buyEstimate, sellEstimate)
  })
  const target = tiers.find(tier => tier.notional === batch.targetNotional) ?? null
  const priceRatio = target?.sufficientLiquidity && target.sell.vwap && target.buy.vwap
    ? target.sell.vwap / target.buy.vwap : null
  const totalFeePct = priceRatio !== null && fees.buy !== null && fees.sell !== null ? fees.buy + fees.sell * priceRatio : null
  const executionEdgePct = priceRatio !== null && Number.isFinite(priceRatio) ? (priceRatio - 1) * 100 : null
  const entryNetEdgePct = dataFresh && executionEdgePct !== null && totalFeePct !== null ? executionEdgePct - totalFeePct : null
  return {
    tiers, target, totalFeePct, entryNetEdgePct,
    expectedSlippagePct: grossEdgePct === null || executionEdgePct === null ? null : Math.max(0, grossEdgePct - executionEdgePct),
    availableDepth: target && Number.isFinite(target.sell.capacityBase)
      ? estimateDepthExecution(buy.instrument, buy.depth, 'BUY', batch.targetNotional, target.sell.capacityBase).executedNotional
      : null,
    roundTrip: dataFresh && target?.sufficientLiquidity
      ? estimateRoundTrip(buy, sell, target, fees, entryNetEdgePct, input.funding, batch.computedAt, batch.holdingMinutes)
      : null,
  }
}

const depthTier = (notional: number, buy: DepthExecutionEstimate, sell: DepthExecutionEstimate): OpportunityDepthTier => ({
  notional, buy, sell,
  sufficientLiquidity: buy.sufficientLiquidity && sell.sufficientLiquidity,
  totalSlippagePct: buy.slippagePct === null || sell.slippagePct === null ? null : buy.slippagePct + sell.slippagePct,
})

/** Reference implementation. scan.rs repeats these operations in the same order. */
export const typescriptVenueMath: VenueMath = {
  engine: 'ts',
  relative({ computedAt, maxQuoteAgeMs, maxFundingTimeSkewMs, marketCount, feeds, pairs }) {
    const mids = feeds.map(midpoint)
    const contributes = feeds.map((feed, i) => {
      const age = feed.observedAt === null ? Infinity : computedAt - feed.observedAt
      return mids[i] !== null && age >= 0 && age <= maxQuoteAgeMs && feed.connected
    })
    const fairValues = Array.from({ length: marketCount }, (_, market) => {
      const values = feeds.flatMap((feed, i) => contributes[i] && feed.market === market ? [mids[i]!] : [])
      return values.length > 0 ? median(values) : null
    })
    return {
      mids, contributes, fairValues,
      pairs: pairs.map(([left, right]) => {
        const a = feeds[left], b = feeds[right], midA = mids[left], midB = mids[right]
        const comparable = a.market === b.market
        const fair = comparable ? fairValues[a.market] : null
        const toFair = (mid: number | null) => mid !== null && fair !== null ? pct(mid - fair, fair) : null
        const windowMismatch = fundingWindowMismatch(a.funding, b.funding, maxFundingTimeSkewMs)
        const annualizedA = annualized(a.funding), annualizedB = annualized(b.funding)
        const difference = (from: number | null, to: number | null) =>
          comparable && windowMismatch === false && from !== null && to !== null ? to - from : null
        return {
          rawMidSpread: midA !== null && midB !== null ? midB - midA : null,
          rawMidSpreadPct: midA !== null && midB !== null ? pct(midB - midA, (midA + midB) / 2) : null,
          basisToFairPct: [toFair(midA), toFair(midB)],
          directions: [spread(a.ask, b.bid), spread(b.ask, a.bid)],
          fundingDifferential: difference(a.funding.rate, b.funding.rate),
          annualizedFundingPct: [annualizedA, annualizedB],
          annualizedDifferentialPct: difference(annualizedA, annualizedB),
          windowMismatch,
        }
      }),
    }
  },
  scan(batch) {
    return {
      cross: batch.cross.map(input => priceCross(input, batch)),
      funding: batch.funding.map(({ differential, annualizedPct }) => ({
        long: !differential ? null : differential > 0 ? 'A' : 'B',
        differential: differential === null ? null : Math.abs(differential),
        annualizedPct: annualizedPct === null ? null : Math.abs(annualizedPct),
      })),
      basis: batch.basis.map(({ bid, ask, contributes, fairValue }) => {
        const midPrice = contributes && bid !== null && ask !== null ? (bid + ask) / 2 : null
        return { midPrice, basisPct: midPrice !== null && fairValue !== null ? pct(midPrice - fairValue, fairValue) : null }
      }),
    }
  },
}

const missing = (value: number | null | undefined): number => value ?? NaN
const nullable = (value: number): number | null => Number.isNaN(value) ? null : value
const units = { BASE: 0, QUOTE: 1, CONTRACTS: 2 }

/** Reads the flat result in the order in which scan.rs wrote it. */
class ResultReader {
  private position = 0
  private readonly values: Float64Array

  constructor(core: VenueCore, kernel: 'venue_relative_value' | 'venue_scan') {
    const length = core.call(kernel)
    if (length < 0) throw new Error('Invalid base quantity')
    if (length === 0) throw new Error('Invalid venue pricing batch')
    this.values = core.numbers(length)
  }

  number(): number { return this.values[this.position++] }
  nullable(): number | null { return nullable(this.number()) }
  flag(): boolean { return this.number() === 1 }

  fill(side: DepthSide, requestedNotional: number): DepthExecutionEstimate {
    return {
      side, requestedNotional, executedNotional: this.number(), baseQuantity: this.number(),
      vwap: this.nullable(), topPrice: this.nullable(), slippagePct: this.nullable(),
      capacityNotional: this.number(), capacityBase: this.number(),
      sufficientLiquidity: this.flag(), levelsConsumed: this.number(),
    }
  }
}

function packBook(batch: number[], { instrument, depth }: VenueInstrumentFeed): void {
  const own = depth && depth.instrumentId === instrument.id && depth.venue === instrument.venue
  const bids = own ? depth.bids : [], asks = own ? depth.asks : []
  const unit = instrument.contractMultiplierUnit
  batch.push(missing(instrument.contractMultiplier), unit === null ? 0 : unit === 'BASE' ? 1 : 2, bids.length, asks.length)
  const push = (level: NormalizedDepthLevel) => batch.push(level.price, level.quantity, missing(units[level.quantityUnit]))
  bids.forEach(push)
  asks.forEach(push)
}

export function wasmVenueMath(core: VenueCore): VenueMath {
  return {
    engine: 'rust-wasm',
    relative({ computedAt, maxQuoteAgeMs, maxFundingTimeSkewMs, marketCount, feeds, pairs }) {
      if (feeds.length === 0) return { mids: [], contributes: [], fairValues: [], pairs: [] }
      const batch = [computedAt, maxQuoteAgeMs, maxFundingTimeSkewMs, feeds.length, marketCount, pairs.length]
      for (const { bid, ask, observedAt, identified, connected, market, funding } of feeds) {
        batch.push(missing(bid), missing(ask), missing(observedAt), Number(identified), Number(connected), market,
          missing(funding.rate), missing(funding.intervalHours), missing(funding.nextFundingAt))
      }
      for (const pair of pairs) batch.push(...pair)
      core.writeNumbers(batch)
      const out = new ResultReader(core, 'venue_relative_value')
      const mids: (number | null)[] = [], contributes: boolean[] = []
      for (let i = 0; i < feeds.length; i++) {
        mids.push(out.nullable())
        contributes.push(out.flag())
      }
      return {
        mids, contributes,
        fairValues: Array.from({ length: marketCount }, () => out.nullable()),
        pairs: pairs.map(() => ({
          rawMidSpread: out.nullable(), rawMidSpreadPct: out.nullable(),
          basisToFairPct: [out.nullable(), out.nullable()],
          directions: [
            { rawSpread: out.nullable(), executableSpreadPct: out.nullable() },
            { rawSpread: out.nullable(), executableSpreadPct: out.nullable() },
          ],
          fundingDifferential: out.nullable(),
          annualizedFundingPct: [out.nullable(), out.nullable()],
          annualizedDifferentialPct: out.nullable(),
          windowMismatch: [false, true][out.number()] ?? null,
        })),
      }
    },
    scan({ computedAt, holdingMinutes, notionals, targetNotional, cross, funding, basis }) {
      if (cross.length + funding.length + basis.length === 0) return { cross: [], funding: [], basis: [] }
      if (cross.length > 0 && notionals.some(value => !Number.isFinite(value) || value <= 0)) {
        throw new Error('requestedNotional must be positive')
      }
      const books = new Map<VenueInstrumentFeed, number>()
      for (const { buy, sell } of cross) for (const feed of [buy, sell]) {
        if (!books.has(feed)) books.set(feed, books.size)
      }
      const targetIndex = notionals.indexOf(targetNotional)
      const batch = [computedAt, holdingMinutes, targetIndex, notionals.length, books.size,
        cross.length, funding.length, basis.length, ...notionals]
      for (const feed of books.keys()) packBook(batch, feed)
      for (const { buy, sell, fees, funding: legs, grossEdgePct, dataFresh } of cross) {
        batch.push(books.get(buy)!, books.get(sell)!, missing(fees.buy), missing(fees.sell), missing(grossEdgePct), Number(dataFresh))
        for (const leg of [legs.buy, legs.sell]) batch.push(missing(leg.rate), missing(leg.intervalHours), missing(leg.nextFundingAt))
      }
      for (const row of funding) batch.push(missing(row.differential), missing(row.annualizedPct))
      for (const row of basis) batch.push(missing(row.bid), missing(row.ask), Number(row.contributes), missing(row.fairValue))
      core.writeNumbers(batch)
      const out = new ResultReader(core, 'venue_scan')
      return {
        cross: cross.map((): CrossPricing => {
          const totalFeePct = out.nullable(), expectedSlippagePct = out.nullable()
          const entryNetEdgePct = out.nullable(), availableDepth = out.nullable()
          const hasRoundTrip = out.flag()
          const scenario = {
            holdingMinutes, convergencePrice: out.number(), exitSpreadAndImpactPct: out.number(), exitFeesPct: out.nullable(),
            fundingCostPct: out.nullable(), failedHedgeLossPct: out.nullable(), netEdgePct: out.nullable(),
          }
          const tiers = notionals.map((notional): OpportunityDepthTier => {
            const buy = out.fill('BUY', notional), sell = out.fill('SELL', notional)
            return { notional, buy, sell, sufficientLiquidity: buy.sufficientLiquidity && sell.sufficientLiquidity, totalSlippagePct: out.nullable() }
          })
          return {
            tiers, target: tiers[targetIndex] ?? null, totalFeePct, expectedSlippagePct, entryNetEdgePct, availableDepth,
            roundTrip: hasRoundTrip ? scenario : null,
          }
        }),
        funding: funding.map(() => ({
          long: ([null, 'A', 'B'] as const)[out.number()], differential: out.nullable(), annualizedPct: out.nullable(),
        })),
        basis: basis.map(() => ({ midPrice: out.nullable(), basisPct: out.nullable() })),
      }
    },
  }
}

/** Engine selected by AMT_COMPUTE_ENGINE. */
export function venueMath(): VenueMath {
  const core = venueCore()
  return core ? wasmVenueMath(core) : typescriptVenueMath
}
