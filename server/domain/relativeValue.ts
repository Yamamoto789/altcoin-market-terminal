import { median } from './statistics.ts'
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

const midpoint = (feed: VenueInstrumentFeed): number | null => {
  const bid = feed.topOfBook?.bid
  const ask = feed.topOfBook?.ask
  if (!feed.topOfBook || feed.topOfBook.instrumentId !== feed.instrument.id || feed.topOfBook.venue !== feed.instrument.venue
    || !Number.isFinite(feed.topOfBook.observedAt) || feed.topOfBook.observedAt <= 0) return null
  return bid !== null && bid !== undefined && ask !== null && ask !== undefined && bid > 0 && ask >= bid && Number.isFinite(bid + ask) ? (bid + ask) / 2 : null
}

const pct = (numerator: number, denominator: number): number | null => denominator > 0 ? numerator / denominator * 100 : null
const annualizedFundingPct = (rate: number | null, intervalHours: number | null): number | null =>
  rate !== null && intervalHours !== null && intervalHours > 0 ? rate * (24 / intervalHours) * 365 * 100 : null

function direction(buy: VenueInstrumentFeed, sell: VenueInstrumentFeed): DirectionalSpread {
  const buyAsk = buy.topOfBook?.ask ?? null
  const sellBid = sell.topOfBook?.bid ?? null
  const rawSpread = buyAsk !== null && sellBid !== null ? sellBid - buyAsk : null
  return {
    buyVenue: buy.instrument.venue,
    sellVenue: sell.instrument.venue,
    buyAsk,
    sellBid,
    rawSpread,
    executableSpreadPct: rawSpread === null || buyAsk === null ? null : pct(rawSpread, buyAsk),
  }
}

function fundingWindowMismatch(a: VenueInstrumentFeed, b: VenueInstrumentFeed, config: RelativeValueConfig): boolean | null {
  const left = a.funding, right = b.funding
  if (!left || !right || left.intervalHours === null || right.intervalHours === null) return null
  if (![left.intervalHours, right.intervalHours].every(value => Number.isFinite(value) && value > 0)) return null
  if (left.intervalHours !== right.intervalHours) return true
  if (left.nextFundingAt === null || right.nextFundingAt === null || !Number.isFinite(left.nextFundingAt) || !Number.isFinite(right.nextFundingAt)) return null
  return Math.abs(left.nextFundingAt - right.nextFundingAt) > config.maxFundingTimeSkewMs
}

export function buildRelativeValueSnapshot(
  input: MultiVenueFeedSnapshot,
  configInput: Partial<RelativeValueConfig> = {},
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
  const byAsset = new Map<string, VenueInstrumentFeed[]>()
  for (const feed of perpetuals) {
    const entries = byAsset.get(feed.instrument.base) ?? []
    entries.push(feed)
    byAsset.set(feed.instrument.base, entries)
  }
  const fairValues: FairValueReference[] = []
  const fairByMarket = new Map<string, number | null>()
  const byMarket = new Map<string, VenueInstrumentFeed[]>()
  for (const feed of perpetuals) {
    const key = `${feed.instrument.base}|${feed.instrument.quote}|${feed.instrument.settle}`
    const entries = byMarket.get(key) ?? []
    entries.push(feed)
    byMarket.set(key, entries)
  }
  for (const [key, feeds] of byMarket) {
    const [asset, quote, settle] = key.split('|')
    const included = feeds.filter((feed) => {
      const age = feed.topOfBook ? computedAt - feed.topOfBook.observedAt : Number.POSITIVE_INFINITY
      return midpoint(feed) !== null && age >= 0 && age <= config.maxQuoteAgeMs && health.get(feed.instrument.venue) === 'CONNECTED'
    })
    const values = included.map(midpoint).filter((value): value is number => value !== null)
    const value = values.length > 0 ? median(values) : null
    fairByMarket.set(key, value)
    fairValues.push({
      asset, quote, settle, price: value,
      contributingVenues: included.map((feed) => feed.instrument.venue).sort(),
      excludedVenues: feeds.filter((feed) => !included.includes(feed)).map((feed) => feed.instrument.venue).sort(),
      computedAt,
    })
  }

  const comparisons: RelativeValueComparison[] = []
  let possiblePairs = 0
  for (const [asset, feeds] of byAsset) {
    const ordered = [...feeds].sort((a, b) => a.instrument.venue.localeCompare(b.instrument.venue))
    possiblePairs += ordered.length * (ordered.length - 1) / 2
    for (let left = 0; left < ordered.length; left += 1) for (let right = left + 1; right < ordered.length; right += 1) {
      const a = ordered[left], b = ordered[right]
      const midA = midpoint(a), midB = midpoint(b)
      const sameMarket = a.instrument.quote === b.instrument.quote && a.instrument.settle === b.instrument.settle
      const fairValue = sameMarket ? fairByMarket.get(`${asset}|${a.instrument.quote}|${a.instrument.settle}`) ?? null : null
      const quoteAgeA = a.topOfBook ? Math.max(0, computedAt - a.topOfBook.observedAt) : null
      const quoteAgeB = b.topOfBook ? Math.max(0, computedAt - b.topOfBook.observedAt) : null
      const quoteTimeSkewMs = a.topOfBook && b.topOfBook ? Math.abs(a.topOfBook.observedAt - b.topOfBook.observedAt) : null
      const futureTimestamp = (a.topOfBook?.observedAt ?? 0) > computedAt + config.maxFutureTimestampMs
        || (b.topOfBook?.observedAt ?? 0) > computedAt + config.maxFutureTimestampMs
      const mismatch = fundingWindowMismatch(a, b, config)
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
      const directions: [DirectionalSpread, DirectionalSpread] = [direction(a, b), direction(b, a)]
      const bestDirection = directions.every((item) => item.executableSpreadPct === null)
        ? null
        : [...directions].sort((x, y) => (y.executableSpreadPct ?? Number.NEGATIVE_INFINITY) - (x.executableSpreadPct ?? Number.NEGATIVE_INFINITY))[0]
      const fatal = ['MISSING_TOP_OF_BOOK', 'INVALID_TOP_OF_BOOK', 'CROSSED_BOOK', 'STALE_QUOTE', 'QUOTE_TIME_SKEW', 'FUTURE_TIMESTAMP', 'VENUE_NOT_CONNECTED']
        .some((issue) => issues.has(issue as RelativeValueQualityIssue))
      const comparable = !issues.has('QUOTE_ASSET_MISMATCH') && !issues.has('SETTLE_ASSET_MISMATCH')
      const executableInputs = !fatal && comparable && bestDirection !== null && bestDirection.executableSpreadPct !== null
      const rateA = a.funding?.rate ?? null, rateB = b.funding?.rate ?? null
      const annualizedA = annualizedFundingPct(rateA, a.funding?.intervalHours ?? null)
      const annualizedB = annualizedFundingPct(rateB, b.funding?.intervalHours ?? null)
      comparisons.push({
        id: `${asset}:${a.instrument.venue}:${b.instrument.venue}`,
        asset, marketType: 'PERPETUAL', venueA: a.instrument.venue, venueB: b.instrument.venue,
        instrumentA: a.instrument.id, instrumentB: b.instrument.id,
        quoteA: a.instrument.quote, quoteB: b.instrument.quote, settleA: a.instrument.settle, settleB: b.instrument.settle,
        midA, midB, fairValue,
        venueABasisToFairPct: midA !== null && fairValue !== null ? pct(midA - fairValue, fairValue) : null,
        venueBBasisToFairPct: midB !== null && fairValue !== null ? pct(midB - fairValue, fairValue) : null,
        rawMidSpread: midA !== null && midB !== null ? midB - midA : null,
        rawMidSpreadPct: midA !== null && midB !== null ? pct(midB - midA, (midA + midB) / 2) : null,
        directions, bestDirection,
        funding: {
          rateA, rateB,
          intervalHoursA: a.funding?.intervalHours ?? null, intervalHoursB: b.funding?.intervalHours ?? null,
          nextFundingAtA: a.funding?.nextFundingAt ?? null, nextFundingAtB: b.funding?.nextFundingAt ?? null,
          differential: comparable && mismatch === false && rateA !== null && rateB !== null ? rateB - rateA : null,
          annualizedPctA: annualizedA, annualizedPctB: annualizedB,
          annualizedDifferentialPct: comparable && mismatch === false && annualizedA !== null && annualizedB !== null ? annualizedB - annualizedA : null,
          windowMismatch: mismatch,
        },
        quoteAgeMs: { venueA: quoteAgeA, venueB: quoteAgeB }, quoteTimeSkewMs,
        executableInputs,
        quality: { status: fatal ? 'UNUSABLE' : issues.size > 0 ? 'PARTIAL' : 'GOOD', issues: [...issues] },
        computedAt,
      })
    }
  }
  const executablePairs = comparisons.filter((comparison) => comparison.executableInputs).length
  return {
    computedAt,
    stale: comparisons.length === 0 || comparisons.every((comparison) => comparison.quality.issues.includes('STALE_QUOTE')),
    coverage: { perpetualFeeds: perpetuals.length, assets: byAsset.size, possiblePairs, computedPairs: comparisons.length, executablePairs },
    fairValues: fairValues.sort((a, b) => a.asset.localeCompare(b.asset) || a.quote.localeCompare(b.quote) || a.settle.localeCompare(b.settle)),
    comparisons: comparisons.sort((a, b) => a.id.localeCompare(b.id)),
  }
}
