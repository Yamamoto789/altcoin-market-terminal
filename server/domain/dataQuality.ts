import type { OpportunityScanSnapshot } from './opportunityScanner.ts'
import type { RelativeValueSnapshot } from './relativeValue.ts'
import type { VenueId } from '../storage/types.ts'
import type { MultiVenueFeedSnapshot, VenueInstrumentFeed } from '../venues/feedManager.ts'
import type { CapabilitySupport, VenueCapability } from '../venues/types.ts'

export type FreshnessState = 'FRESH' | 'STALE' | 'MISSING' | 'FUTURE_TIMESTAMP'

export interface FieldQuality {
  state: FreshnessState
  available: boolean
  observedAt: number | null
  ageMs: number | null
  staleAfterMs: number
}

export interface InstrumentDataQuality {
  instrumentId: string
  venue: VenueId
  symbol: string
  fields: {
    topOfBook: FieldQuality
    ticker: FieldQuality
    funding: FieldQuality
    openInterest: FieldQuality
    markPrice: FieldQuality
    indexPrice: FieldQuality
    depth: FieldQuality
  }
  requestErrors: string[]
  missingFields: string[]
  measuredZeroFields: string[]
}

export interface DataQualityConfig {
  topOfBookStaleMs: number
  restStaleMs: number
  maxFutureTimestampMs: number
}

const DEFAULT_CONFIG: DataQualityConfig = {
  topOfBookStaleMs: 10_000,
  restStaleMs: 120_000,
  maxFutureTimestampMs: 5_000,
}

export interface DataQualitySnapshot {
  computedAt: number
  status: 'GOOD' | 'DEGRADED' | 'UNAVAILABLE'
  semantics: {
    unavailableEncoding: 'NULL'
    measuredZeroEncoding: '0'
    confidenceMeaning: 'DATA_COMPLETENESS_ONLY'
  }
  coverage: {
    venuesConfigured: number
    venuesConnected: number
    instrumentsDiscovered: number
    instrumentsTracked: number
    feeds: number
    fieldsAvailable: number
    fieldsExpected: number
    relativePairs: number
    executableInputPairs: number
    opportunities: number
    actionableOpportunities: number
  }
  venues: {
    venue: VenueId
    state: string
    lastSuccessfulAt: number | null
    failureCount: number
    requestError: string | null
    capabilities: Record<VenueCapability, CapabilitySupport>
  }[]
  instruments: InstrumentDataQuality[]
  alignment: {
    relativePairs: number
    alignedPairs: number
    stalePairs: number
    futureTimestampPairs: number
    maxObservedSkewMs: number | null
  }
  historicalCoverage: {
    binanceLiquidations: {
      historicalAvailable: false
      liveCoverageFrom: number | null
    }
    venueTopOfBook: {
      retained: false
      historicalCoverageFrom: null
    }
    venueRestSnapshots: {
      retained: false
      historicalCoverageFrom: null
    }
  }
}

const quality = (
  available: boolean,
  observedAt: number | null,
  computedAt: number,
  staleAfterMs: number,
  maxFutureTimestampMs: number,
): FieldQuality => {
  if (!available || observedAt === null || !Number.isFinite(observedAt) || observedAt <= 0) return { state: 'MISSING', available: false, observedAt, ageMs: null, staleAfterMs }
  const rawAge = computedAt - observedAt
  const state = rawAge < -maxFutureTimestampMs ? 'FUTURE_TIMESTAMP' : rawAge > staleAfterMs ? 'STALE' : 'FRESH'
  return { state, available: true, observedAt, ageMs: Math.max(0, rawAge), staleAfterMs }
}

const zeroFields = (feed: VenueInstrumentFeed): string[] => {
  const values: [string, unknown][] = [
    ['ticker.last', feed.ticker?.last], ['ticker.bid', feed.ticker?.bid], ['ticker.ask', feed.ticker?.ask],
    ['funding.rate', feed.funding?.rate], ['openInterest.raw', feed.openInterest?.raw],
    ['markPrice.price', feed.markPrice?.price], ['indexPrice.price', feed.indexPrice?.price],
  ]
  return values.filter(([, value]) => value === 0).map(([name]) => name)
}

function instrumentQuality(feed: VenueInstrumentFeed, computedAt: number, config: DataQualityConfig): InstrumentDataQuality {
  const fields = {
    topOfBook: quality(feed.topOfBook?.bid != null && feed.topOfBook?.ask != null, feed.topOfBook?.observedAt ?? null, computedAt, config.topOfBookStaleMs, config.maxFutureTimestampMs),
    ticker: quality(feed.ticker !== null, feed.ticker?.observedAt ?? null, computedAt, config.restStaleMs, config.maxFutureTimestampMs),
    funding: quality(feed.funding !== null, feed.funding?.knownAt ?? null, computedAt, config.restStaleMs, config.maxFutureTimestampMs),
    openInterest: quality(feed.openInterest !== null, feed.openInterest?.knownAt ?? null, computedAt, config.restStaleMs, config.maxFutureTimestampMs),
    markPrice: quality(feed.markPrice !== null, feed.markPrice?.knownAt ?? null, computedAt, config.restStaleMs, config.maxFutureTimestampMs),
    indexPrice: quality(feed.indexPrice !== null, feed.indexPrice?.knownAt ?? null, computedAt, config.restStaleMs, config.maxFutureTimestampMs),
    depth: quality(feed.depth !== null, feed.depth?.knownAt ?? null, computedAt, config.restStaleMs, config.maxFutureTimestampMs),
  }
  return {
    instrumentId: feed.instrument.id, venue: feed.instrument.venue, symbol: feed.instrument.venueSymbol,
    fields, requestErrors: [...feed.errors],
    missingFields: Object.entries(fields).filter(([, value]) => value.state === 'MISSING').map(([name]) => name),
    measuredZeroFields: zeroFields(feed),
  }
}

export function buildDataQualitySnapshot(input: {
  feeds: MultiVenueFeedSnapshot
  capabilities: Record<string, Record<VenueCapability, CapabilitySupport>>
  relative: RelativeValueSnapshot
  opportunities: OpportunityScanSnapshot
  liquidationCoverageFrom: number | null
}, configInput: Partial<DataQualityConfig> = {}): DataQualitySnapshot {
  const config = { ...DEFAULT_CONFIG, ...configInput }
  const computedAt = input.feeds.computedAt
  const instruments = input.feeds.feeds.map((feed) => instrumentQuality(feed, computedAt, config))
  const fields = instruments.flatMap((instrument) => Object.values(instrument.fields))
  const venues = input.feeds.venues.map((venue) => ({
    venue: venue.venue, state: venue.health.state, lastSuccessfulAt: venue.health.lastSuccessfulAt,
    failureCount: venue.failureCount, requestError: venue.health.error,
    capabilities: input.capabilities[venue.venue] ?? {} as Record<VenueCapability, CapabilitySupport>,
  }))
  const futureTimestampPairs = input.relative.comparisons.filter((row) => row.quality.issues.includes('FUTURE_TIMESTAMP')).length
  const stalePairs = input.relative.comparisons.filter((row) => row.quality.issues.includes('STALE_QUOTE')).length
  const alignedPairs = input.relative.comparisons.filter((row) => !row.quality.issues.includes('QUOTE_TIME_SKEW')
    && !row.quality.issues.includes('STALE_QUOTE') && !row.quality.issues.includes('FUTURE_TIMESTAMP')).length
  const skews = input.relative.comparisons.map(row => row.quoteTimeSkewMs)
    .filter((skew): skew is number => skew !== null && Number.isFinite(skew))
  const connected = venues.filter((venue) => venue.state === 'CONNECTED').length
  const unavailable = venues.length === 0 || instruments.length === 0
  const degraded = venues.some((venue) => venue.state !== 'CONNECTED')
    || instruments.some(instrument => instrument.requestErrors.length > 0)
    || fields.some((field) => field.state !== 'FRESH')
    || input.relative.comparisons.some((row) => row.quality.status === 'UNUSABLE')
  return {
    computedAt,
    status: unavailable ? 'UNAVAILABLE' : degraded ? 'DEGRADED' : 'GOOD',
    semantics: { unavailableEncoding: 'NULL', measuredZeroEncoding: '0', confidenceMeaning: 'DATA_COMPLETENESS_ONLY' },
    coverage: {
      venuesConfigured: venues.length, venuesConnected: connected,
      instrumentsDiscovered: input.feeds.venues.reduce((sum, venue) => sum + venue.instrumentsDiscovered, 0),
      instrumentsTracked: input.feeds.venues.reduce((sum, venue) => sum + venue.instrumentsTracked, 0),
      feeds: instruments.length,
      fieldsAvailable: fields.filter((field) => field.available).length, fieldsExpected: fields.length,
      relativePairs: input.relative.coverage.computedPairs, executableInputPairs: input.relative.coverage.executablePairs,
      opportunities: input.opportunities.coverage.crossExchange, actionableOpportunities: input.opportunities.coverage.actionable,
    },
    venues, instruments,
    alignment: {
      relativePairs: input.relative.comparisons.length, alignedPairs, stalePairs, futureTimestampPairs,
      maxObservedSkewMs: skews.length > 0 ? Math.max(...skews) : null,
    },
    historicalCoverage: {
      binanceLiquidations: { historicalAvailable: false, liveCoverageFrom: input.liquidationCoverageFrom },
      venueTopOfBook: { retained: false, historicalCoverageFrom: null },
      venueRestSnapshots: { retained: false, historicalCoverageFrom: null },
    },
  }
}
