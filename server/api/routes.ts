import type { FastifyInstance, FastifyReply } from 'fastify'
import type {
  MarketEvent, OverviewSnapshot, RecoveryAsset, RotationQuery, Sector,
  SymbolDetail, UniverseCoverage,
} from '../../handoff/types.ts'
import { buildMarketMap, filterRotation } from '../domain/aggregates.ts'
import { ModelNotReadyError, type SnapshotService } from '../services/snapshotService.ts'
import type { StorageRepositories } from '../storage/types.ts'
import { randomUUID } from 'node:crypto'
import { evaluateAlertRules } from '../domain/alerts.ts'
import type { AlertRule, AlertRuleType, VenueId } from '../storage/types.ts'
import type { MultiVenueFeedManager } from '../venues/feedManager.ts'
import { buildRelativeValueSnapshot } from '../domain/relativeValue.ts'
import { parseOpportunityKind, type OpportunityService } from '../services/opportunityService.ts'
import { VENUE_IDS, type ApiSnapshot, type Paginated } from './contracts.ts'
import type { MarketType } from '../venues/types.ts'
import { buildDataQualitySnapshot } from '../domain/dataQuality.ts'
import type { OperationsService } from '../services/operationsService.ts'

const staleAfterMs = 20 * 60_000
const ALERT_RULE_TYPES = new Set<AlertRuleType>([
  'MARKET_STRESS_EVENT_DETECTED', 'SYMBOL_CROSSES_EMA200', 'SYMBOL_RECOVERY_THRESHOLD',
  'WATCHLIST_CONDITION', 'FUNDING_EXTREME', 'OI_REGIME_CHANGE', 'CROSS_EXCHANGE_OPPORTUNITY',
])

function wrap<T, Coverage = UniverseCoverage>(data: T, computedAt: number, coverage?: Coverage): ApiSnapshot<T, Coverage> {
  return { data, computedAt, stale: Date.now() - computedAt > staleAfterMs, ...(coverage ? { coverage } : {}) }
}

const venueId = (value: string): VenueId | null => {
  const normalized = value.toUpperCase()
  return (VENUE_IDS as readonly string[]).includes(normalized) ? normalized as VenueId : null
}

const boundedInteger = (value: string | undefined, fallback: number, maximum: number): number | null => {
  if (value === undefined) return fallback
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? Math.min(maximum, parsed) : null
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof ModelNotReadyError) return reply.code(503).send({ error: { code: error.code, message: error.message } })
  const message = error instanceof Error ? error.message : String(error)
  return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message } })
}

export async function registerRoutes(
  app: FastifyInstance,
  service: SnapshotService,
  storage: StorageRepositories | null = null,
  venueFeeds: MultiVenueFeedManager | null = null,
  opportunities: OpportunityService | null = null,
  operations: OperationsService | null = null,
) {
  let watchlist: string[] = []
  const currentSnapshot = () => {
    try { return service.getSnapshot() } catch (error) {
      if (error instanceof ModelNotReadyError) return null
      throw error
    }
  }
  const eventContext = (id: string): { event: MarketEvent; computedAt: number; coverage: UniverseCoverage } | null => {
    const current = currentSnapshot()
    if (current?.event.id === id) return { event: current.event, computedAt: current.computedAt, coverage: current.coverage }
    const stored = storage?.events.get(id)
    return stored ? { event: stored.payload as MarketEvent, computedAt: stored.updatedAt, coverage: stored.coverage as UniverseCoverage } : null
  }
  const eventAssets = (id: string): { assets: RecoveryAsset[]; computedAt: number; coverage: UniverseCoverage } | null => {
    const current = currentSnapshot()
    if (current?.event.id === id) return { assets: current.assets, computedAt: current.computedAt, coverage: current.coverage }
    const stored = storage?.eventSnapshots.latest(id, 'ROTATION')
    return stored && Array.isArray(stored.payload)
      ? { assets: stored.payload as RecoveryAsset[], computedAt: stored.computedAt, coverage: stored.coverage as UniverseCoverage }
      : null
  }
  const requireStorage = (reply: FastifyReply): StorageRepositories | null => {
    if (storage) return storage
    reply.code(503).send({ error: { code: 'STORAGE_UNAVAILABLE', message: 'Durable storage is unavailable.' } })
    return null
  }
  const structureComputedAt = (data: NonNullable<ReturnType<SnapshotService['getMarketStructureSymbol']>>) => Math.max(
    data.openInterest.at(-1)?.knownAt ?? 0, data.fundingHistory.at(-1)?.knownAt ?? 0,
    data.currentFunding?.knownAt ?? 0, data.takerFlow?.knownAt ?? 0, data.liquidations.raw.at(-1)?.knownAt ?? 0,
    data.state?.evaluatedAt ?? 0,
  ) || Date.now()
  const systemHealth = () => ({
    ...service.status(),
    venues: venueFeeds?.snapshot().venues ?? [],
    opportunities: opportunities?.status() ?? null,
  })
  const dataQuality = () => {
    if (!venueFeeds || !opportunities) return null
    const feeds = venueFeeds.snapshot()
    return buildDataQualitySnapshot({
      feeds,
      capabilities: venueFeeds.capabilities(),
      relative: buildRelativeValueSnapshot(feeds),
      opportunities: opportunities.snapshot(),
      liquidationCoverageFrom: service.getMarketStructureStatus()?.liquidationCoverageFrom ?? null,
    })
  }
  app.get('/api/health', async () => systemHealth())
  app.get('/api/system/health', async () => systemHealth())
  app.get('/api/system/operations', async (_request, reply) => {
    if (!operations) return reply.code(503).send({ error: { code: 'OPERATIONS_UNAVAILABLE', message: 'Operational telemetry is unavailable.' } })
    return operations.snapshot()
  })
  app.get('/api/data-quality', async (_request, reply) => {
    const snapshot = dataQuality()
    if (!snapshot) return reply.code(503).send({ error: { code: 'DATA_QUALITY_UNAVAILABLE', message: 'Venue feeds or opportunity scanner are unavailable.' } })
    return snapshot
  })
  app.get<{ Params: { venue: string } }>('/api/data-quality/:venue', async (request, reply) => {
    const parsed = venueId(request.params.venue)
    if (!parsed) return reply.code(400).send({ error: { code: 'INVALID_VENUE', message: `Expected one of ${VENUE_IDS.join(', ')}.` } })
    const snapshot = dataQuality()
    if (!snapshot) return reply.code(503).send({ error: { code: 'DATA_QUALITY_UNAVAILABLE', message: 'Venue feeds or opportunity scanner are unavailable.' } })
    const venue = snapshot.venues.find((row) => row.venue === parsed)
    if (!venue) return reply.code(404).send({ error: { code: 'VENUE_NOT_FOUND', message: 'Venue is not configured.' } })
    const instruments = snapshot.instruments.filter((row) => row.venue === parsed)
    return { computedAt: snapshot.computedAt, status: venue.state === 'CONNECTED' && instruments.every((row) => Object.values(row.fields).every((field) => field.state === 'FRESH')) ? 'GOOD' : 'DEGRADED', semantics: snapshot.semantics, venue, instruments }
  })
  app.get('/api/venues', async (_request, reply) => {
    if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
    const snapshot = venueFeeds.snapshot()
    return wrap({ capabilities: venueFeeds.capabilities(), health: snapshot.venues }, snapshot.computedAt)
  })
  app.get('/api/venues/status', async (_request, reply) => {
    if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
    const snapshot = venueFeeds.snapshot()
    return wrap(snapshot.venues, snapshot.computedAt)
  })
  app.get('/api/venues/feeds', async (_request, reply) => {
    if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
    const snapshot = venueFeeds.snapshot()
    return wrap(snapshot.feeds, snapshot.computedAt)
  })
  app.get<{ Params: { venue: string } }>('/api/venues/:venue/health', async (request, reply) => {
    if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
    const venue = venueId(request.params.venue)
    if (!venue) return reply.code(400).send({ error: { code: 'INVALID_VENUE', message: `Expected one of ${VENUE_IDS.join(', ')}.` } })
    const snapshot = venueFeeds.snapshot()
    const status = snapshot.venues.find((row) => row.venue === venue)
    if (!status) return reply.code(404).send({ error: { code: 'VENUE_NOT_FOUND', message: 'Venue is not configured.' } })
    return wrap(status, snapshot.computedAt)
  })
  app.get<{ Params: { venue: string }; Querystring: { limit?: string; offset?: string; base?: string; marketType?: MarketType } }>(
    '/api/venues/:venue/instruments', async (request, reply) => {
      if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
      const venue = venueId(request.params.venue)
      if (!venue) return reply.code(400).send({ error: { code: 'INVALID_VENUE', message: `Expected one of ${VENUE_IDS.join(', ')}.` } })
      const offset = boundedInteger(request.query.offset, 0, Number.MAX_SAFE_INTEGER)
      const limit = boundedInteger(request.query.limit, 100, 1_000)
      if (offset === null || limit === null) return reply.code(400).send({ error: { code: 'INVALID_PAGINATION', message: 'limit and offset must be non-negative integers.' } })
      const base = request.query.base?.toUpperCase()
      const marketType = request.query.marketType?.toUpperCase() as MarketType | undefined
      if (marketType && !['SPOT', 'PERPETUAL', 'FUTURE'].includes(marketType)) return reply.code(400).send({ error: { code: 'INVALID_MARKET_TYPE', message: 'Expected SPOT, PERPETUAL, or FUTURE.' } })
      const matched = venueFeeds.instruments(venue).filter((instrument) => (!base || instrument.base === base) && (!marketType || instrument.marketType === marketType))
      const page: Paginated<(typeof matched)[number]> = { rows: matched.slice(offset, offset + limit), matched: matched.length, offset, limit }
      return wrap(page, venueFeeds.snapshot().computedAt)
    },
  )
  app.get<{ Querystring: { venue?: string; limit?: string; offset?: string; base?: string; marketType?: MarketType } }>('/api/instruments', async (request, reply) => {
    if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
    const parsedVenue = request.query.venue === undefined ? undefined : venueId(request.query.venue)
    if (request.query.venue !== undefined && !parsedVenue) return reply.code(400).send({ error: { code: 'INVALID_VENUE', message: `Expected one of ${VENUE_IDS.join(', ')}.` } })
    const venue = parsedVenue ?? undefined
    const offset = boundedInteger(request.query.offset, 0, Number.MAX_SAFE_INTEGER)
    const limit = boundedInteger(request.query.limit, 100, 1_000)
    if (offset === null || limit === null) return reply.code(400).send({ error: { code: 'INVALID_PAGINATION', message: 'limit and offset must be non-negative integers.' } })
    const base = request.query.base?.toUpperCase()
    const marketType = request.query.marketType?.toUpperCase() as MarketType | undefined
    if (marketType && !['SPOT', 'PERPETUAL', 'FUTURE'].includes(marketType)) return reply.code(400).send({ error: { code: 'INVALID_MARKET_TYPE', message: 'Expected SPOT, PERPETUAL, or FUTURE.' } })
    const matched = venueFeeds.instruments(venue).filter((instrument) => (!base || instrument.base === base) && (!marketType || instrument.marketType === marketType))
    return wrap({ rows: matched.slice(offset, offset + limit), matched: matched.length, offset, limit }, venueFeeds.snapshot().computedAt)
  })
  app.get('/api/relative-value', async (_request, reply) => {
    if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
    return buildRelativeValueSnapshot(venueFeeds.snapshot())
  })
  app.get<{ Params: { asset: string } }>('/api/relative-value/:asset', async (request, reply) => {
    if (!venueFeeds) return reply.code(503).send({ error: { code: 'VENUE_FEEDS_UNAVAILABLE', message: 'Multi-venue feeds are unavailable.' } })
    const asset = request.params.asset.toUpperCase()
    const snapshot = buildRelativeValueSnapshot(venueFeeds.snapshot())
    const comparisons = snapshot.comparisons.filter((row) => row.asset === asset)
    if (comparisons.length === 0) return reply.code(404).send({ error: { code: 'ASSET_NOT_FOUND', message: 'No relative-value pair is cached for this asset.' } })
    return { ...snapshot, fairValues: snapshot.fairValues.filter((row) => row.asset === asset), comparisons,
      coverage: { ...snapshot.coverage, assets: 1, computedPairs: comparisons.length, executablePairs: comparisons.filter((row) => row.executableInputs).length } }
  })
  app.get('/api/opportunities/status', async (_request, reply) => {
    if (!opportunities) return reply.code(503).send({ error: { code: 'OPPORTUNITY_SCANNER_UNAVAILABLE', message: 'Opportunity scanner is unavailable.' } })
    return opportunities.status()
  })
  app.get('/api/opportunities', async (_request, reply) => {
    if (!opportunities) return reply.code(503).send({ error: { code: 'OPPORTUNITY_SCANNER_UNAVAILABLE', message: 'Opportunity scanner is unavailable.' } })
    return opportunities.snapshot()
  })
  app.get('/api/market/status', async (_request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      return wrap(snapshot.status, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/market/breadth', async (_request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      return wrap(snapshot.breadth, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Querystring: { search?: string; limit?: string; offset?: string } }>('/api/market/symbols', async (request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      const search = request.query.search?.trim().toUpperCase() ?? ''
      const matched = search ? snapshot.symbols.filter((symbol) => symbol.symbol.includes(search) || symbol.base.includes(search)) : snapshot.symbols
      const offset = Math.max(0, Number(request.query.offset ?? 0))
      const limit = Math.max(0, Math.min(1_000, Number(request.query.limit ?? matched.length)))
      return wrap({ rows: matched.slice(offset, offset + limit), matched: matched.length, universeSize: snapshot.status.universeSize }, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { symbol: string } }>('/api/market/symbols/:symbol', async (request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      const symbol = snapshot.symbols.find((candidate) => candidate.symbol === request.params.symbol.toUpperCase())
      if (!symbol) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'Symbol is not in the current computed market universe.' } })
      return wrap(symbol, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/market/stress', async (_request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      return wrap(snapshot.stress, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/market-structure/status', async (_request, reply) => {
    const status = service.getMarketStructureStatus()
    if (!status) return reply.code(503).send({ error: { code: 'MARKET_STRUCTURE_UNAVAILABLE', message: 'Market-structure collection is unavailable.' } })
    const computedAt = Math.max(status.lastOiSuccessAt ?? 0, status.lastFundingSuccessAt ?? 0, status.lastLiquidationAt ?? 0)
    return wrap(status, computedAt || Date.now())
  })
  app.get('/api/market-structure', async (_request, reply) => {
    const data = service.getMarketStructureMarket()
    if (!data) return reply.code(503).send({ error: { code: 'MARKET_STRUCTURE_UNAVAILABLE', message: 'Market-structure collection is unavailable.' } })
    return wrap(data, data.computedAt ?? Date.now())
  })
  app.get<{ Params: { symbol: string } }>('/api/market-structure/:symbol/open-interest', async (request, reply) => {
    if (!service.getMarketStructureStatus()) return reply.code(503).send({ error: { code: 'MARKET_STRUCTURE_UNAVAILABLE', message: 'Market-structure collection is unavailable.' } })
    const data = service.getMarketStructureSymbol(request.params.symbol)
    if (!data) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'No market-structure state exists for this symbol.' } })
    const computedAt = data.openInterest.at(-1)?.knownAt ?? structureComputedAt(data)
    return { ...wrap(data.openInterest, computedAt, { observations: data.openInterest.length }), quality: { missing: data.openInterest.length === 0, zeroMeaning: 'MEASURED_ZERO_ONLY' } }
  })
  app.get<{ Params: { symbol: string } }>('/api/market-structure/:symbol/funding', async (request, reply) => {
    if (!service.getMarketStructureStatus()) return reply.code(503).send({ error: { code: 'MARKET_STRUCTURE_UNAVAILABLE', message: 'Market-structure collection is unavailable.' } })
    const data = service.getMarketStructureSymbol(request.params.symbol)
    if (!data) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'No market-structure state exists for this symbol.' } })
    const computedAt = Math.max(data.currentFunding?.knownAt ?? 0, data.fundingHistory.at(-1)?.knownAt ?? 0) || structureComputedAt(data)
    return { ...wrap({ current: data.currentFunding, history: data.fundingHistory }, computedAt,
      { historyObservations: data.fundingHistory.length, currentAvailable: data.currentFunding !== null }),
      quality: { missing: data.currentFunding === null && data.fundingHistory.length === 0, futureRatesForwardFilled: false } }
  })
  app.get<{ Params: { symbol: string } }>('/api/market-structure/:symbol/liquidations', async (request, reply) => {
    if (!service.getMarketStructureStatus()) return reply.code(503).send({ error: { code: 'MARKET_STRUCTURE_UNAVAILABLE', message: 'Market-structure collection is unavailable.' } })
    const data = service.getMarketStructureSymbol(request.params.symbol)
    if (!data) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'No market-structure state exists for this symbol.' } })
    const computedAt = data.liquidations.raw.at(-1)?.knownAt ?? structureComputedAt(data)
    return { ...wrap(data.liquidations, computedAt, {
      historicalAvailable: false, historicalCoverageFrom: data.liquidations.historicalCoverageFrom,
      observations: data.liquidations.raw.length,
    }), quality: { observedZero: data.liquidations.raw.length === 0 && data.liquidations.historicalCoverageFrom !== null,
      unavailableBeforeCoverage: true } }
  })
  app.get<{ Params: { symbol: string } }>('/api/market-structure/:symbol/taker-flow', async (request, reply) => {
    if (!service.getMarketStructureStatus()) return reply.code(503).send({ error: { code: 'MARKET_STRUCTURE_UNAVAILABLE', message: 'Market-structure collection is unavailable.' } })
    const data = service.getMarketStructureSymbol(request.params.symbol)
    if (!data) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'No market-structure state exists for this symbol.' } })
    const computedAt = data.takerFlow?.knownAt ?? structureComputedAt(data)
    return { ...wrap(data.takerFlow, computedAt, { available: data.takerFlow !== null }), quality: { source: 'CLOSED_15M_CANDLE_TAKER_FIELDS', missing: data.takerFlow === null } }
  })
  app.get<{ Params: { symbol: string } }>('/api/market-structure/:symbol', async (request, reply) => {
    const data = service.getMarketStructureSymbol(request.params.symbol)
    if (!data) return reply.code(503).send({ error: { code: 'MARKET_STRUCTURE_UNAVAILABLE', message: 'Market-structure collection is unavailable.' } })
    return wrap(data, structureComputedAt(data))
  })
  app.get('/api/events/active', async (_request, reply) => {
    if (!service.isInitialized()) return reply.code(503).send({ error: { code: 'MODEL_NOT_READY', message: 'The model is starting.' } })
    const active = service.getActiveEvent()
    const status = service.status()
    return wrap(active, status.computedAt ?? Date.now())
  })
  app.get<{ Querystring: { limit?: string } }>('/api/events', async (request, reply) => {
    try {
      const limit = Math.max(0, Number(request.query.limit ?? 20))
      const current = currentSnapshot()
      const stored = storage?.events.list(limit).map((event) => event.payload as MarketEvent) ?? []
      const events = [...new Map([...(current ? [current.event] : []), ...stored].map((event) => [event.id, event])).values()]
        .sort((a, b) => b.eventDetectedAt - a.eventDetectedAt).slice(0, limit)
      const computedAt = Math.max(current?.computedAt ?? 0, ...storage?.events.list(limit).map((event) => event.updatedAt) ?? [], service.status().computedAt ?? Date.now())
      return wrap(events, computedAt || Date.now())
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string } }>('/api/events/:id', async (request, reply) => {
    try {
      const context = eventContext(request.params.id)
      if (!context) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event.' } })
      return wrap(context.event, context.computedAt, context.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string } }>('/api/events/:id/overview', async (request, reply) => {
    try {
      const current = currentSnapshot()
      if (current?.event.id === request.params.id) return wrap(current.overview, current.computedAt, current.coverage)
      const stored = storage?.eventSnapshots.latest(request.params.id, 'OVERVIEW')
      if (!stored) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event or overview snapshot.' } })
      return wrap(stored.payload as OverviewSnapshot, stored.computedAt, stored.coverage as UniverseCoverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.post<{ Params: { id: string }; Body: RotationQuery }>('/api/events/:id/rotation', async (request, reply) => {
    try {
      const stored = eventAssets(request.params.id)
      if (!stored) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event or rotation snapshot.' } })
      return wrap(filterRotation(stored.assets, { ...(request.body ?? {}), eventId: request.params.id }), stored.computedAt, stored.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string } }>('/api/events/:id/rotation', async (request, reply) => {
    try {
      const stored = eventAssets(request.params.id)
      if (!stored) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event or rotation snapshot.' } })
      return wrap(filterRotation(stored.assets, { eventId: request.params.id }), stored.computedAt, stored.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string; symbol: string } }>('/api/events/:id/symbols/:symbol', async (request, reply) => {
    try {
      const snapshot = currentSnapshot()
      const currentDetail = snapshot?.event.id === request.params.id ? snapshot.details.get(request.params.symbol.toUpperCase()) : null
      const stored = currentDetail ? null : storage?.eventSymbols.get(request.params.id, request.params.symbol)
      const detail = currentDetail ?? stored?.payload as SymbolDetail | undefined
      if (!detail) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'Symbol is not in the computed event universe.' } })
      return wrap(detail, snapshot?.event.id === request.params.id ? snapshot.computedAt : stored!.computedAt,
        (snapshot?.event.id === request.params.id ? snapshot.coverage : stored!.coverage) as UniverseCoverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string }; Querystring: { sector?: Sector | 'All' } }>('/api/events/:id/map', async (request, reply) => {
    try {
      const stored = eventAssets(request.params.id)
      if (!stored) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event or map snapshot.' } })
      const sector = request.query.sector
      const assets = !sector || sector === 'All' ? stored.assets : stored.assets.filter((asset) => asset.sector === sector)
      return wrap(buildMarketMap(assets), stored.computedAt, stored.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/watchlist', async () => wrap(storage?.watchlists.get() ?? watchlist, Date.now()))
  app.put<{ Body: { symbols?: string[] } | string[] }>('/api/watchlist', async (request, reply) => {
    const symbols = Array.isArray(request.body) ? request.body : request.body?.symbols
    if (!Array.isArray(symbols)) return reply.code(400).send({ error: { code: 'INVALID_BODY', message: 'Expected a symbol array.' } })
    const previous = storage?.watchlists.get() ?? watchlist
    watchlist = storage?.watchlists.set(symbols.map(String)) ?? [...new Set(symbols.map((symbol) => String(symbol).toUpperCase()))]
    if (storage) {
      const all = [...new Set([...previous, ...watchlist])]
      const now = Date.now()
      const events = evaluateAlertRules(storage.alerts.listRules(true), {
        evaluatedAt: now, activeEventId: service.getActiveEvent()?.id ?? null, previousActiveEventId: service.getActiveEvent()?.id ?? null,
        marketStressActive: false, previousMarketStressActive: false, opportunities: [],
        symbols: all.map((symbol) => ({ symbol, aboveEma200: null, recoveryPct: null, inWatchlist: watchlist.includes(symbol), fundingRate: null, oiChangePct: null })),
        previousSymbols: all.map((symbol) => ({ symbol, aboveEma200: null, recoveryPct: null, inWatchlist: previous.includes(symbol), fundingRate: null, oiChangePct: null })),
      })
      for (const event of events) storage.alerts.recordEvent(event)
    }
    return reply.code(204).send()
  })
  app.get('/api/alerts/rules', async (_request, reply) => {
    const repositories = requireStorage(reply)
    if (!repositories) return
    const rules = repositories.alerts.listRules()
    return wrap(rules, Math.max(0, ...rules.map((rule) => rule.updatedAt)) || Date.now())
  })
  app.post<{ Body: { type?: AlertRuleType; enabled?: boolean; symbol?: string | null; venue?: VenueId | null; parameters?: Record<string, unknown> } }>('/api/alerts/rules', async (request, reply) => {
    const repositories = requireStorage(reply)
    if (!repositories) return
    if (!request.body?.type || !ALERT_RULE_TYPES.has(request.body.type)) return reply.code(400).send({ error: { code: 'INVALID_ALERT_TYPE', message: 'Unknown alert rule type.' } })
    const now = Date.now()
    const rule: AlertRule = {
      id: `RULE-${randomUUID()}`, type: request.body.type, enabled: request.body.enabled ?? true,
      symbol: request.body.symbol?.toUpperCase() ?? null, venue: request.body.venue ?? null,
      parameters: request.body.parameters ?? {}, createdAt: now, updatedAt: now,
    }
    return reply.code(201).send(wrap(repositories.alerts.createRule(rule), now))
  })
  app.put<{ Params: { id: string }; Body: Partial<Pick<AlertRule, 'type' | 'enabled' | 'symbol' | 'venue' | 'parameters'>> }>('/api/alerts/rules/:id', async (request, reply) => {
    const repositories = requireStorage(reply)
    if (!repositories) return
    if (request.body.type && !ALERT_RULE_TYPES.has(request.body.type)) return reply.code(400).send({ error: { code: 'INVALID_ALERT_TYPE', message: 'Unknown alert rule type.' } })
    const patch = { ...request.body, ...(request.body.symbol !== undefined ? { symbol: request.body.symbol?.toUpperCase() ?? null } : {}) }
    const rule = repositories.alerts.updateRule(request.params.id, patch, Date.now())
    if (!rule) return reply.code(404).send({ error: { code: 'ALERT_RULE_NOT_FOUND', message: 'Unknown alert rule.' } })
    return wrap(rule, rule.updatedAt)
  })
  app.delete<{ Params: { id: string } }>('/api/alerts/rules/:id', async (request, reply) => {
    const repositories = requireStorage(reply)
    if (!repositories) return
    if (!repositories.alerts.deleteRule(request.params.id)) return reply.code(404).send({ error: { code: 'ALERT_RULE_NOT_FOUND', message: 'Unknown alert rule.' } })
    return reply.code(204).send()
  })
  app.get<{ Querystring: { limit?: string; status?: 'TRIGGERED' | 'ACKNOWLEDGED' } }>('/api/alerts/events', async (request, reply) => {
    const repositories = requireStorage(reply)
    if (!repositories) return
    const events = repositories.alerts.listEvents({ limit: Math.min(1_000, Math.max(0, Number(request.query.limit ?? 100))), status: request.query.status })
    return wrap(events, Math.max(0, ...events.map((event) => event.triggeredAt)) || Date.now())
  })
  app.post<{ Params: { id: string } }>('/api/alerts/events/:id/acknowledge', async (request, reply) => {
    const repositories = requireStorage(reply)
    if (!repositories) return
    const event = repositories.alerts.acknowledge(request.params.id, Date.now())
    if (!event) return reply.code(404).send({ error: { code: 'ALERT_EVENT_NOT_FOUND', message: 'Unknown alert event.' } })
    return wrap(event, event.acknowledgedAt!)
  })
  app.get<{ Params: { kind: string } }>('/api/arbitrage/:kind', async (request, reply) => {
    if (!opportunities) return reply.code(503).send({ error: { code: 'OPPORTUNITY_SCANNER_UNAVAILABLE', message: 'Opportunity scanner is unavailable.' } })
    const kind = parseOpportunityKind(request.params.kind)
    if (!kind) return reply.code(400).send({ error: { code: 'INVALID_OPPORTUNITY_KIND', message: 'Expected CROSS_EXCHANGE, FUNDING, or BASIS.' } })
    const snapshot = opportunities.snapshot()
    return {
      ...wrap(opportunities.list(kind) as unknown[], snapshot.computedAt || Date.now(), snapshot.coverage),
      stale: snapshot.stale,
      quality: { classificationMeaning: 'EXECUTABLE_INPUT_QUALITY_NOT_GUARANTEED_PROFIT' },
    }
  })
}
