import { venueMath, type PairPricing, type VenueMath } from '../compute/venueMath.ts'
import type { VenueId } from '../storage/types.ts'
import type { MultiVenueFeedSnapshot, VenueInstrumentFeed } from '../venues/feedManager.ts'

export type RelativeValueQualityIssue =
  | 'MISSING_TOP_OF_BOOK'
  | 'INVALID_TOP_OF_BOOK'
  | 'CROSSED_BOOK'
  | 'STALE_QUOTE'
  | 'QUOTE_TIME_SKEW'
  | 'VENUE_NOT_CONNECTED'
  | 'QUOTE_ASSET_MISMATCH'
  | 'SETTLE_ASSET_MISMATCH'
  | 'FUNDING_UNAVAILABLE'
  | 'FUNDING_INTERVAL_UNAVAILABLE'
  | 'FUNDING_WINDOW_MISMATCH'
  | 'FUTURE_TIMESTAMP'

export interface RelativeValueConfig {
  maxQuoteAgeMs: number
  maxQuoteSkewMs: number
  maxFundingTimeSkewMs: number
  maxFundingAgeMs: number
  maxFutureTimestampMs: number
}

const DEFAULT_CONFIG: RelativeValueConfig = {
  maxQuoteAgeMs: 10_000,
  maxQuoteSkewMs: 5_000,
  maxFundingTimeSkewMs: 5 * 60_000,
  maxFundingAgeMs: 120_000,
  maxFutureTimestampMs: 5_000,
}

export interface FairValueReference {
  asset: string
  quote: string
  settle: string
  price: number | null
  contributingVenues: VenueId[]
  excludedVenues: VenueId[]
  computedAt: number
}

export interface DirectionalSpread {
  buyVenue: VenueId
  sellVenue: VenueId
  buyAsk: number | null
  sellBid: number | null
  rawSpread: number | null
  executableSpreadPct: number | null
}

export interface RelativeValueComparison {
  id: string
  asset: string
  marketType: 'PERPETUAL'
  venueA: VenueId
  venueB: VenueId
  instrumentA: string
  instrumentB: string
  quoteA: string
  quoteB: string
  settleA: string
  settleB: string
  midA: number | null
  midB: number | null
  fairValue: number | null
  venueABasisToFairPct: number | null
  venueBBasisToFairPct: number | null
  rawMidSpread: number | null
  rawMidSpreadPct: number | null
  directions: [DirectionalSpread, DirectionalSpread]
  bestDirection: DirectionalSpread | null
  funding: {
    rateA: number | null
    rateB: number | null
    intervalHoursA: number | null
    intervalHoursB: number | null
    nextFundingAtA: number | null
    nextFundingAtB: number | null
    differential: number | null
    annualizedPctA: number | null
    annualizedPctB: number | null
    annualizedDifferentialPct: number | null
    windowMismatch: boolean | null
  }
  quoteAgeMs: { venueA: number | null; venueB: number | null }
  quoteTimeSkewMs: number | null
  executableInputs: boolean
  quality: {
    status: 'GOOD' | 'PARTIAL' | 'UNUSABLE'
    issues: RelativeValueQualityIssue[]
  }
  computedAt: number
}

export interface RelativeValueSnapshot {
  computedAt: number
  stale: boolean
  coverage: {
    perpetualFeeds: number
    assets: number
    possiblePairs: number
    computedPairs: number
    executablePairs: number
  }
  fairValues: FairValueReference[]
  comparisons: RelativeValueComparison[]
}

export function buildRelativeValueSnapshot(
  input: MultiVenueFeedSnapshot,
  configInput: Partial<RelativeValueConfig> = {},
  math: VenueMath = venueMath(),
): RelativeValueSnapshot {
  const config = { ...DEFAULT_CONFIG, ...configInput }
  const computedAt = input.computedAt
  const health = new Map(input.venues.map((venue) => [venue.venue, venue.health.state]))
  const perpetuals = input.feeds.filter(feed => feed.instrument.marketType === 'PERPETUAL' && feed.instrument.status === 'TRADING')
    .map(feed => {
      const funding = feed.funding
      if (!funding) return feed
      const age = computedAt - funding.knownAt
      const valid = funding.instrumentId === feed.instrument.id && funding.venue === feed.instrument.venue
        && Number.isFinite(funding.rate) && age >= 0 && age <= config.maxFundingAgeMs
        && (funding.nextFundingAt === null || funding.nextFundingAt > computedAt)
      return valid ? feed : { ...feed, funding: null }
    })
  const byAsset = new Map<string, number[]>()
  const byMarket = new Map<string, number[]>()
  const group = (groups: Map<string, number[]>, key: string, index: number) => {
    const entries = groups.get(key) ?? []
    entries.push(index)
    groups.set(key, entries)
  }
  for (const [index, { instrument }] of perpetuals.entries()) {
    group(byAsset, instrument.base, index)
    group(byMarket, `${instrument.base}|${instrument.quote}|${instrument.settle}`, index)
  }
  const marketOf: number[] = []
  for (const [market, members] of [...byMarket.values()].entries()) for (const index of members) marketOf[index] = market
  const pairs = [...byAsset.values()].flatMap((members) => {
    const ordered = [...members].sort((a, b) => perpetuals[a].instrument.venue.localeCompare(perpetuals[b].instrument.venue))
    return ordered.flatMap((left, i) => ordered.slice(i + 1).map((right): [number, number] => [left, right]))
  })
  const pricing = math.relative({
    computedAt, maxQuoteAgeMs: config.maxQuoteAgeMs, maxFundingTimeSkewMs: config.maxFundingTimeSkewMs,
    marketCount: byMarket.size, pairs,
    feeds: perpetuals.map(({ instrument, topOfBook, funding }, index) => ({
      bid: topOfBook?.bid ?? null, ask: topOfBook?.ask ?? null, observedAt: topOfBook?.observedAt ?? null,
      identified: topOfBook?.instrumentId === instrument.id && topOfBook.venue === instrument.venue,
      connected: health.get(instrument.venue) === 'CONNECTED', market: marketOf[index],
      funding: {
        rate: funding?.rate ?? null, intervalHours: funding?.intervalHours ?? null, nextFundingAt: funding?.nextFundingAt ?? null,
      },
    })),
  })
  const fairValues = [...byMarket].map(([key, members], market): FairValueReference => {
    const [asset, quote, settle] = key.split('|')
    const venuesWhere = (contributes: boolean) => members.filter((index) => pricing.contributes[index] === contributes)
      .map((index) => perpetuals[index].instrument.venue).sort()
    return {
      asset, quote, settle, price: pricing.fairValues[market],
      contributingVenues: venuesWhere(true), excludedVenues: venuesWhere(false), computedAt,
    }
  })

  const comparisons = pairs.map(([left, right], index) => compare(
    perpetuals[left], perpetuals[right], [pricing.mids[left], pricing.mids[right]],
    pricing.fairValues[marketOf[left]], pricing.pairs[index], health, computedAt, config,
  ))
  const executablePairs = comparisons.filter((comparison) => comparison.executableInputs).length
  return {
    computedAt,
    stale: comparisons.length === 0 || comparisons.every((comparison) => comparison.quality.issues.includes('STALE_QUOTE')),
    coverage: { perpetualFeeds: perpetuals.length, assets: byAsset.size, possiblePairs: pairs.length, computedPairs: comparisons.length, executablePairs },
    fairValues: fairValues.sort((a, b) => a.asset.localeCompare(b.asset) || a.quote.localeCompare(b.quote) || a.settle.localeCompare(b.settle)),
    comparisons: comparisons.sort((a, b) => a.id.localeCompare(b.id)),
  }
}

// Guards stay here. Every quality issue is derived from the inputs, whichever engine set the prices.
function compare(
  a: VenueInstrumentFeed, b: VenueInstrumentFeed, [midA, midB]: (number | null)[], marketFairValue: number | null,
  pricing: PairPricing, health: ReadonlyMap<VenueId, string>, computedAt: number, config: RelativeValueConfig,
): RelativeValueComparison {
  const quoteAgeA = a.topOfBook ? Math.max(0, computedAt - a.topOfBook.observedAt) : null
  const quoteAgeB = b.topOfBook ? Math.max(0, computedAt - b.topOfBook.observedAt) : null
  const quoteTimeSkewMs = a.topOfBook && b.topOfBook ? Math.abs(a.topOfBook.observedAt - b.topOfBook.observedAt) : null
  const futureTimestamp = (a.topOfBook?.observedAt ?? 0) > computedAt + config.maxFutureTimestampMs
    || (b.topOfBook?.observedAt ?? 0) > computedAt + config.maxFutureTimestampMs
  const mismatch = pricing.windowMismatch
  const issues = new Set<RelativeValueQualityIssue>()
  if (!a.topOfBook || !b.topOfBook) issues.add('MISSING_TOP_OF_BOOK')
  if (midA === null || midB === null) issues.add('INVALID_TOP_OF_BOOK')
  if ((a.topOfBook?.bid ?? 0) > (a.topOfBook?.ask ?? Number.POSITIVE_INFINITY)
    || (b.topOfBook?.bid ?? 0) > (b.topOfBook?.ask ?? Number.POSITIVE_INFINITY)) issues.add('CROSSED_BOOK')
  if ((quoteAgeA ?? Number.POSITIVE_INFINITY) > config.maxQuoteAgeMs || (quoteAgeB ?? Number.POSITIVE_INFINITY) > config.maxQuoteAgeMs) issues.add('STALE_QUOTE')
  if ((quoteTimeSkewMs ?? Number.POSITIVE_INFINITY) > config.maxQuoteSkewMs) issues.add('QUOTE_TIME_SKEW')
  if (futureTimestamp) issues.add('FUTURE_TIMESTAMP')
  if (health.get(a.instrument.venue) !== 'CONNECTED' || health.get(b.instrument.venue) !== 'CONNECTED') issues.add('VENUE_NOT_CONNECTED')
  if (a.instrument.quote !== b.instrument.quote) issues.add('QUOTE_ASSET_MISMATCH')
  if (a.instrument.settle !== b.instrument.settle) issues.add('SETTLE_ASSET_MISMATCH')
  if (!a.funding || !b.funding) issues.add('FUNDING_UNAVAILABLE')
  if (a.funding?.intervalHours === null || b.funding?.intervalHours === null) issues.add('FUNDING_INTERVAL_UNAVAILABLE')
  if (mismatch === true) issues.add('FUNDING_WINDOW_MISMATCH')
  const direction = (buy: VenueInstrumentFeed, sell: VenueInstrumentFeed, index: 0 | 1): DirectionalSpread => ({
    buyVenue: buy.instrument.venue, sellVenue: sell.instrument.venue,
    buyAsk: buy.topOfBook?.ask ?? null, sellBid: sell.topOfBook?.bid ?? null, ...pricing.directions[index],
  })
  const directions: [DirectionalSpread, DirectionalSpread] = [direction(a, b, 0), direction(b, a, 1)]
  const bestDirection = directions.every((item) => item.executableSpreadPct === null)
    ? null
    : [...directions].sort((x, y) => (y.executableSpreadPct ?? Number.NEGATIVE_INFINITY) - (x.executableSpreadPct ?? Number.NEGATIVE_INFINITY))[0]
  const fatal = ['MISSING_TOP_OF_BOOK', 'INVALID_TOP_OF_BOOK', 'CROSSED_BOOK', 'STALE_QUOTE', 'QUOTE_TIME_SKEW', 'FUTURE_TIMESTAMP', 'VENUE_NOT_CONNECTED']
    .some((issue) => issues.has(issue as RelativeValueQualityIssue))
  const comparable = !issues.has('QUOTE_ASSET_MISMATCH') && !issues.has('SETTLE_ASSET_MISMATCH')
  const executableInputs = !fatal && comparable && bestDirection !== null && bestDirection.executableSpreadPct !== null
  const asset = a.instrument.base
  return {
    id: `${asset}:${a.instrument.venue}:${b.instrument.venue}`,
    asset, marketType: 'PERPETUAL', venueA: a.instrument.venue, venueB: b.instrument.venue,
    instrumentA: a.instrument.id, instrumentB: b.instrument.id,
    quoteA: a.instrument.quote, quoteB: b.instrument.quote, settleA: a.instrument.settle, settleB: b.instrument.settle,
    midA, midB, fairValue: comparable ? marketFairValue : null,
    venueABasisToFairPct: pricing.basisToFairPct[0], venueBBasisToFairPct: pricing.basisToFairPct[1],
    rawMidSpread: pricing.rawMidSpread, rawMidSpreadPct: pricing.rawMidSpreadPct,
    directions, bestDirection,
    funding: {
      rateA: a.funding?.rate ?? null, rateB: b.funding?.rate ?? null,
      intervalHoursA: a.funding?.intervalHours ?? null, intervalHoursB: b.funding?.intervalHours ?? null,
      nextFundingAtA: a.funding?.nextFundingAt ?? null, nextFundingAtB: b.funding?.nextFundingAt ?? null,
      differential: pricing.fundingDifferential,
      annualizedPctA: pricing.annualizedFundingPct[0], annualizedPctB: pricing.annualizedFundingPct[1],
      annualizedDifferentialPct: pricing.annualizedDifferentialPct,
      windowMismatch: mismatch,
    },
    quoteAgeMs: { venueA: quoteAgeA, venueB: quoteAgeB }, quoteTimeSkewMs,
    executableInputs,
    quality: { status: fatal ? 'UNUSABLE' : issues.size > 0 ? 'PARTIAL' : 'GOOD', issues: [...issues] },
    computedAt,
  }
}
