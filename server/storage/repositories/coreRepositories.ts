import { sampleCapacity } from '../capacity.ts'
import { decodeSnapshot, encodeSnapshot } from '../snapshotCodec.ts'
import type { DatabaseSync, StatementSync } from 'node:sqlite'
import type { StorageDatabase } from '../database.ts'
import type {
  AlertEvent, AlertRule, Candle15mRecord, DataCoverageInterval, InstrumentRecord, InstrumentUpsert, MarketStructureObservation,
  OpportunitySnapshot, StorageRepositories, StoredEvent, VenueHealthObservation,
  RetentionPolicy, RetentionResult,
} from '../types.ts'

const encode = (value: unknown) => JSON.stringify(value ?? null)
const decode = (value: string) => JSON.parse(value) as unknown

function timestamp(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${field} must be a non-negative UTC epoch-millisecond integer`)
  return value
}

function instrumentFromRow(row: Record<string, unknown>): InstrumentRecord {
  return {
    id: Number(row.id), canonicalId: String(row.canonical_id), venue: String(row.venue) as InstrumentRecord['venue'],
    venueSymbol: String(row.venue_symbol), base: String(row.base), quote: String(row.quote), settleAsset: String(row.settle_asset),
    marketType: String(row.market_type), contractType: String(row.contract_type),
    contractMultiplier: row.contract_multiplier === null ? null : Number(row.contract_multiplier),
    priceTick: row.price_tick === null ? null : Number(row.price_tick), quantityStep: row.quantity_step === null ? null : Number(row.quantity_step),
    status: String(row.status), metadata: row.metadata_json === null ? null : decode(String(row.metadata_json)) as Record<string, unknown>,
    firstSeenAt: Number(row.first_seen_at), lastSeenAt: Number(row.last_seen_at),
  }
}

export class InstrumentRepository {
  constructor(private readonly database: DatabaseSync) {}

  upsert(input: InstrumentUpsert): InstrumentRecord {
    const firstSeenAt = timestamp(input.firstSeenAt ?? input.lastSeenAt, 'firstSeenAt')
    const lastSeenAt = timestamp(input.lastSeenAt, 'lastSeenAt')
    this.database.prepare(`
      INSERT INTO instruments (
        canonical_id, venue, venue_symbol, base, quote, settle_asset, market_type, contract_type,
        contract_multiplier, price_tick, quantity_step, status, metadata_json, first_seen_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(canonical_id) DO UPDATE SET
        venue_symbol=excluded.venue_symbol, base=excluded.base, quote=excluded.quote,
        settle_asset=excluded.settle_asset, market_type=excluded.market_type,
        contract_type=excluded.contract_type, contract_multiplier=excluded.contract_multiplier,
        price_tick=excluded.price_tick, quantity_step=excluded.quantity_step,
        status=excluded.status, metadata_json=excluded.metadata_json, last_seen_at=excluded.last_seen_at
    `).run(
      input.canonicalId, input.venue, input.venueSymbol, input.base, input.quote, input.settleAsset,
      input.marketType, input.contractType, input.contractMultiplier, input.priceTick, input.quantityStep,
      input.status, input.metadata === null ? null : encode(input.metadata), firstSeenAt, lastSeenAt,
    )
    return this.getByCanonicalId(input.canonicalId)!
  }

  upsertMany(inputs: InstrumentUpsert[]): InstrumentRecord[] {
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const records = inputs.map((input) => this.upsert(input))
      this.database.exec('COMMIT')
      return records
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  getByCanonicalId(canonicalId: string): InstrumentRecord | null {
    const row = this.database.prepare('SELECT * FROM instruments WHERE canonical_id = ?').get(canonicalId) as Record<string, unknown> | undefined
    return row ? instrumentFromRow(row) : null
  }

  getByVenueSymbol(venue: InstrumentRecord['venue'], venueSymbol: string): InstrumentRecord | null {
    const row = this.database.prepare('SELECT * FROM instruments WHERE venue = ? AND venue_symbol = ?').get(venue, venueSymbol) as Record<string, unknown> | undefined
    return row ? instrumentFromRow(row) : null
  }

  list(venue?: InstrumentRecord['venue']): InstrumentRecord[] {
    const rows = (venue
      ? this.database.prepare('SELECT * FROM instruments WHERE venue = ? ORDER BY canonical_id').all(venue)
      : this.database.prepare('SELECT * FROM instruments ORDER BY canonical_id').all()) as Record<string, unknown>[]
    return rows.map(instrumentFromRow)
  }
}

export class ExchangeMetadataRepository {
  constructor(private readonly database: DatabaseSync) {}

  put(venue: string, key: string, value: unknown, observedAt: number): void {
    this.database.prepare(`
      INSERT INTO exchange_metadata (venue, metadata_key, value_json, observed_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(venue, metadata_key) DO UPDATE SET value_json=excluded.value_json, observed_at=excluded.observed_at
    `).run(venue, key, encode(value), timestamp(observedAt, 'observedAt'))
  }

  list(venue: string): { key: string; value: unknown; observedAt: number }[] {
    const rows = this.database.prepare('SELECT metadata_key, value_json, observed_at FROM exchange_metadata WHERE venue = ? ORDER BY metadata_key').all(venue) as Record<string, unknown>[]
    return rows.map((row) => ({ key: String(row.metadata_key), value: decode(String(row.value_json)), observedAt: Number(row.observed_at) }))
  }
}

export class CandleRepository {
  private write?: StatementSync
  private range?: StatementSync
  constructor(private readonly storage: StorageDatabase) {}

  upsertMany(candles: Candle15mRecord[]): void {
    const statement = this.write ??= this.storage.connection().prepare(`
      INSERT INTO candles_15m (
        instrument_id, open_at, close_at, open, high, low, close, base_volume, quote_volume,
        taker_buy_base, taker_buy_quote, trade_count, known_at, ingested_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(instrument_id, open_at) DO UPDATE SET
        close_at=excluded.close_at, open=excluded.open, high=excluded.high, low=excluded.low,
        close=excluded.close, base_volume=excluded.base_volume, quote_volume=excluded.quote_volume,
        taker_buy_base=excluded.taker_buy_base, taker_buy_quote=excluded.taker_buy_quote, trade_count=excluded.trade_count,
        known_at=excluded.known_at, ingested_at=excluded.ingested_at
      WHERE (close_at, open, high, low, close, base_volume, quote_volume, taker_buy_base, taker_buy_quote, trade_count, known_at)
        IS NOT (excluded.close_at, excluded.open, excluded.high, excluded.low, excluded.close, excluded.base_volume,
          excluded.quote_volume, excluded.taker_buy_base, excluded.taker_buy_quote, excluded.trade_count, excluded.known_at)
    `)
    this.storage.transaction(() => {
      for (const candle of candles) statement.run(
        candle.instrumentId, timestamp(candle.openAt, 'openAt'), timestamp(candle.closeAt, 'closeAt'),
        candle.open, candle.high, candle.low, candle.close, candle.baseVolume, candle.quoteVolume,
        candle.takerBuyBase, candle.takerBuyQuote ?? null, candle.tradeCount, timestamp(candle.knownAt, 'knownAt'), timestamp(candle.ingestedAt, 'ingestedAt'),
      )
    })
  }

  listRange(instrumentId: number, from: number, to: number): Candle15mRecord[] {
    const statement = this.range ??= this.storage.connection().prepare(`
      SELECT instrument_id, open_at, close_at, open, high, low, close, base_volume, quote_volume,
             taker_buy_base, taker_buy_quote, trade_count, known_at, ingested_at
      FROM candles_15m WHERE instrument_id = ? AND open_at BETWEEN ? AND ? ORDER BY open_at
    `)
    const rows = statement.all(instrumentId, from, to) as Record<string, unknown>[]
    return rows.map((row) => ({
      instrumentId: Number(row.instrument_id), openAt: Number(row.open_at), closeAt: Number(row.close_at),
      open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close),
      baseVolume: Number(row.base_volume), quoteVolume: Number(row.quote_volume), takerBuyBase: Number(row.taker_buy_base),
      ...(row.taker_buy_quote === null ? {} : { takerBuyQuote: Number(row.taker_buy_quote) }),
      tradeCount: row.trade_count === null ? null : Number(row.trade_count), knownAt: Number(row.known_at), ingestedAt: Number(row.ingested_at),
    }))
  }
}

export class MarketSnapshotRepository {
  constructor(private readonly database: DatabaseSync) {}

  save(input: { id: string; computedAt: number; stale: boolean; coverage: unknown; payload: unknown; createdAt?: number }): void {
    const createdAt = input.createdAt ?? Date.now()
    this.database.prepare(`
      INSERT INTO market_snapshots (id, computed_at, stale, coverage_json, payload_json, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET computed_at=excluded.computed_at, stale=excluded.stale,
        coverage_json=excluded.coverage_json, payload_json=excluded.payload_json
      WHERE (computed_at, stale, coverage_json, payload_json)
        IS NOT (excluded.computed_at, excluded.stale, excluded.coverage_json, excluded.payload_json)
    `).run(input.id, timestamp(input.computedAt, 'computedAt'), input.stale ? 1 : 0, encode(input.coverage), encode(input.payload), timestamp(createdAt, 'createdAt'))
  }

  latest(): { id: string; computedAt: number; stale: boolean; coverage: unknown; payload: unknown } | null {
    const row = this.database.prepare('SELECT * FROM market_snapshots ORDER BY computed_at DESC LIMIT 1').get() as Record<string, unknown> | undefined
    return row ? { id: String(row.id), computedAt: Number(row.computed_at), stale: Boolean(row.stale), coverage: decode(String(row.coverage_json)), payload: decode(String(row.payload_json)) } : null
  }
}

export class StressDiagnosticRepository {
  constructor(private readonly database: DatabaseSync) {}

  save(input: { barOpenAt: number; barCloseAt: number; knownAt: number; coveragePct: number; conditionsMet: number; stressActive: boolean; payload: unknown; createdAt?: number }): void {
    this.database.prepare(`
      INSERT INTO stress_diagnostics (bar_open_at, bar_close_at, known_at, coverage_pct, conditions_met, stress_active, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bar_open_at, known_at) DO UPDATE SET coverage_pct=excluded.coverage_pct,
        conditions_met=excluded.conditions_met, stress_active=excluded.stress_active, payload_json=excluded.payload_json
    `).run(input.barOpenAt, input.barCloseAt, input.knownAt, input.coveragePct, input.conditionsMet, input.stressActive ? 1 : 0, encode(input.payload), input.createdAt ?? Date.now())
  }

  latest(limit = 100): unknown[] {
    const rows = this.database.prepare('SELECT payload_json FROM stress_diagnostics ORDER BY known_at DESC LIMIT ?').all(Math.max(0, limit)) as { payload_json: string }[]
    return rows.map((row) => decode(row.payload_json))
  }
}

function eventFromRow(row: Record<string, unknown>): StoredEvent {
  return {
    id: String(row.id), eventOnsetAt: Number(row.event_onset_at), eventDetectedAt: Number(row.event_detected_at), stressPeakAt: Number(row.stress_peak_at),
    status: String(row.status) as StoredEvent['status'], coverage: decode(String(row.coverage_json)), stressDiagnostics: decode(String(row.stress_diagnostics_json)),
    anchors: decode(String(row.anchors_json)), payload: decode(String(row.payload_json)), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
    closedAt: row.closed_at === null ? null : Number(row.closed_at),
  }
}

export class EventRepository {
  constructor(private readonly database: DatabaseSync) {}

  upsert(event: StoredEvent): void {
    this.database.prepare(`
      INSERT INTO events (id, event_onset_at, event_detected_at, stress_peak_at, status, coverage_json,
        stress_diagnostics_json, anchors_json, payload_json, created_at, updated_at, closed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET stress_peak_at=excluded.stress_peak_at, status=excluded.status,
        coverage_json=excluded.coverage_json, stress_diagnostics_json=excluded.stress_diagnostics_json,
        anchors_json=excluded.anchors_json, payload_json=excluded.payload_json,
        updated_at=excluded.updated_at, closed_at=excluded.closed_at
    `).run(
      event.id, timestamp(event.eventOnsetAt, 'eventOnsetAt'), timestamp(event.eventDetectedAt, 'eventDetectedAt'),
      timestamp(event.stressPeakAt, 'stressPeakAt'), event.status, encode(event.coverage), encode(event.stressDiagnostics), encode(event.anchors),
      encode(event.payload), timestamp(event.createdAt, 'createdAt'), timestamp(event.updatedAt, 'updatedAt'), event.closedAt,
    )
  }

  get(id: string): StoredEvent | null {
    const row = this.database.prepare('SELECT * FROM events WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? eventFromRow(row) : null
  }

  list(limit = 100): StoredEvent[] {
    const rows = this.database.prepare('SELECT * FROM events ORDER BY event_detected_at DESC LIMIT ?').all(Math.max(0, limit)) as Record<string, unknown>[]
    return rows.map(eventFromRow)
  }
}

export class EventSnapshotRepository {
  constructor(private readonly database: DatabaseSync) {}

  save(eventId: string, kind: string, computedAt: number, payload: unknown, coverage: unknown): void {
    this.database.prepare(`
      INSERT INTO event_snapshots (event_id, snapshot_kind, computed_at, payload_json, coverage_json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(event_id, snapshot_kind, computed_at) DO UPDATE SET payload_json=excluded.payload_json, coverage_json=excluded.coverage_json
      WHERE (payload_json, coverage_json) IS NOT (excluded.payload_json, excluded.coverage_json)
    `).run(eventId, kind, timestamp(computedAt, 'computedAt'), encodeSnapshot(encode(payload)), encode(coverage))
  }

  latestRotationAt(eventId: string): number | null {
    const row = this.database.prepare("SELECT MAX(computed_at) AS at FROM event_snapshots WHERE event_id=? AND snapshot_kind='ROTATION'")
      .get(eventId) as { at: number | null }
    return row.at
  }

  overviewAt(eventId: string, computedAt: number): unknown {
    const row = this.database.prepare("SELECT payload_json FROM event_snapshots WHERE event_id=? AND snapshot_kind='OVERVIEW' AND computed_at=?")
      .get(eventId, computedAt) as { payload_json: string } | undefined
    return row ? decodeSnapshot(row.payload_json) : null
  }

  latest(eventId: string, kind: string): { computedAt: number; payload: unknown; coverage: unknown } | null {
    const row = this.database.prepare(`
      SELECT computed_at, payload_json, coverage_json FROM event_snapshots
      WHERE event_id = ? AND snapshot_kind = ? ORDER BY computed_at DESC LIMIT 1
    `).get(eventId, kind) as Record<string, unknown> | undefined
    return row ? { computedAt: Number(row.computed_at), payload: decodeSnapshot(String(row.payload_json)), coverage: decode(String(row.coverage_json)) } : null
  }
}

export class EventSymbolRepository {
  private write?: StatementSync
  constructor(private readonly storage: StorageDatabase) {}

  saveMany(eventId: string, computedAt: number, entries: { symbol: string; payload: unknown }[], coverage: unknown): void {
    this.saveEncoded(eventId, computedAt, new Map(entries.map(entry => [entry.symbol, encodeSnapshot(encode(entry.payload))])), coverage)
  }

  saveEncoded(eventId: string, computedAt: number, details: ReadonlyMap<string, string>, coverage: unknown): void {
    const statement = this.write ??= this.storage.connection().prepare(`
      INSERT INTO event_symbol_snapshots (event_id, symbol, computed_at, payload_json, coverage_json)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(event_id, symbol) DO UPDATE SET computed_at=excluded.computed_at,
        payload_json=excluded.payload_json, coverage_json=excluded.coverage_json
      WHERE (computed_at, payload_json, coverage_json) IS NOT (excluded.computed_at, excluded.payload_json, excluded.coverage_json)
    `)
    const encodedCoverage = encode(coverage)
    this.storage.transaction(() => {
      for (const [symbol, json] of details) statement.run(eventId, symbol, timestamp(computedAt, 'computedAt'), json, encodedCoverage)
    })
  }

  get(eventId: string, symbol: string): { computedAt: number; payload: unknown; coverage: unknown } | null {
    const row = this.storage.connection().prepare(`
      SELECT computed_at, payload_json, coverage_json FROM event_symbol_snapshots
      WHERE event_id = ? AND symbol = ?
    `).get(eventId, symbol.toUpperCase()) as Record<string, unknown> | undefined
    return row ? { computedAt: Number(row.computed_at), payload: decodeSnapshot(String(row.payload_json)), coverage: decode(String(row.coverage_json)) } : null
  }
}

export class WatchlistRepository {
  constructor(private readonly storage: StorageDatabase) {}

  get(id = 'default'): string[] {
    const rows = this.storage.connection().prepare('SELECT symbol FROM watchlist_items WHERE watchlist_id = ? ORDER BY position').all(id) as { symbol: string }[]
    return rows.map((row) => row.symbol)
  }

  set(symbols: string[], id = 'default', now = Date.now()): string[] {
    const normalized = [...new Set(symbols.map((symbol) => symbol.trim().toUpperCase()).filter(Boolean))]
    const database = this.storage.connection()
    this.storage.transaction(() => {
      database.prepare(`
        INSERT INTO watchlists (id, created_at, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET updated_at=excluded.updated_at
      `).run(id, now, now)
      database.prepare('DELETE FROM watchlist_items WHERE watchlist_id = ?').run(id)
      const insert = database.prepare('INSERT INTO watchlist_items (watchlist_id, symbol, position, added_at) VALUES (?, ?, ?, ?)')
      normalized.forEach((symbol, position) => insert.run(id, symbol, position, now))
    })
    return normalized
  }
}

export class MarketStructureRepository {
  constructor(private readonly database: DatabaseSync, private readonly storage?: StorageDatabase) {}

  save(observation: MarketStructureObservation): void {
    this.database.prepare(`
      INSERT INTO market_structure_observations (instrument_id, venue, observation_type, exchange_timestamp,
        interval_start, interval_end, known_at, ingested_at, value_json, quality_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(instrument_id, observation_type, known_at) DO UPDATE SET
        exchange_timestamp=excluded.exchange_timestamp, interval_start=excluded.interval_start,
        interval_end=excluded.interval_end, ingested_at=excluded.ingested_at,
        value_json=excluded.value_json, quality_json=excluded.quality_json
    `).run(
      observation.instrumentId, observation.venue, observation.observationType, observation.exchangeTimestamp,
      observation.intervalStart, observation.intervalEnd, timestamp(observation.knownAt, 'knownAt'),
      timestamp(observation.ingestedAt, 'ingestedAt'), encode(observation.value), encode(observation.quality),
    )
  }

  saveMany(observations: MarketStructureObservation[]): void {
    if (!this.storage) { for (const observation of observations) this.save(observation); return }
    this.storage.transaction(() => { for (const observation of observations) this.save(observation) })
  }

  list(instrumentId: number, type: MarketStructureObservation['observationType'], fromKnownAt: number, toKnownAt: number): MarketStructureObservation[] {
    const rows = this.database.prepare(`
      SELECT * FROM market_structure_observations
      WHERE instrument_id = ? AND observation_type = ? AND known_at BETWEEN ? AND ? ORDER BY known_at
    `).all(instrumentId, type, fromKnownAt, toKnownAt) as Record<string, unknown>[]
    return rows.map((row) => ({
      instrumentId: Number(row.instrument_id), venue: String(row.venue) as MarketStructureObservation['venue'],
      observationType: String(row.observation_type) as MarketStructureObservation['observationType'],
      exchangeTimestamp: row.exchange_timestamp === null ? null : Number(row.exchange_timestamp),
      intervalStart: row.interval_start === null ? null : Number(row.interval_start), intervalEnd: row.interval_end === null ? null : Number(row.interval_end),
      knownAt: Number(row.known_at), ingestedAt: Number(row.ingested_at), value: decode(String(row.value_json)), quality: decode(String(row.quality_json)),
    }))
  }
}

export class VenueHealthRepository {
  constructor(private readonly database: DatabaseSync) {}

  record(observation: VenueHealthObservation): void {
    this.database.prepare(`
      INSERT INTO venue_health (venue, observed_at, state, last_successful_at, failure_count, details_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(venue, observed_at) DO UPDATE SET state=excluded.state, last_successful_at=excluded.last_successful_at,
        failure_count=excluded.failure_count, details_json=excluded.details_json
    `).run(observation.venue, timestamp(observation.observedAt, 'observedAt'), observation.state, observation.lastSuccessfulAt, observation.failureCount, encode(observation.details))
  }

  latest(): VenueHealthObservation[] {
    const rows = this.database.prepare(`
      SELECT health.* FROM venue_health health
      JOIN (SELECT venue, MAX(observed_at) observed_at FROM venue_health GROUP BY venue) latest
      ON latest.venue = health.venue AND latest.observed_at = health.observed_at
      ORDER BY health.venue
    `).all() as Record<string, unknown>[]
    return rows.map((row) => ({
      venue: String(row.venue) as VenueHealthObservation['venue'], observedAt: Number(row.observed_at),
      state: String(row.state) as VenueHealthObservation['state'], lastSuccessfulAt: row.last_successful_at === null ? null : Number(row.last_successful_at),
      failureCount: Number(row.failure_count), details: decode(String(row.details_json)),
    }))
  }
}

export class DataCoverageIntervalRepository {
  constructor(private readonly database: DatabaseSync) {}

  start(interval: DataCoverageInterval): void {
    this.database.prepare(`
      INSERT INTO data_coverage_intervals (id, venue, feed, started_at, ended_at, details_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(interval.id, interval.venue, interval.feed, timestamp(interval.startedAt, 'startedAt'),
      interval.endedAt, encode(interval.details))
  }

  finish(id: string, endedAt: number): boolean {
    const result = this.database.prepare(`
      UPDATE data_coverage_intervals SET ended_at = ?
      WHERE id = ? AND ended_at IS NULL AND started_at <= ?
    `).run(timestamp(endedAt, 'endedAt'), id, endedAt)
    return Number(result.changes) > 0
  }

  closeDangling(venue: DataCoverageInterval['venue'], feed: DataCoverageInterval['feed']): number {
    const result = this.database.prepare(`
      UPDATE data_coverage_intervals SET ended_at = started_at
      WHERE venue = ? AND feed = ? AND ended_at IS NULL
    `).run(venue, feed)
    return Number(result.changes)
  }

  list(
    venue: DataCoverageInterval['venue'], feed: DataCoverageInterval['feed'],
    from = 0, to = Number.MAX_SAFE_INTEGER,
  ): DataCoverageInterval[] {
    const rows = this.database.prepare(`
      SELECT * FROM data_coverage_intervals
      WHERE venue = ? AND feed = ? AND started_at <= ?
        AND (ended_at IS NULL OR ended_at >= ?)
      ORDER BY started_at
    `).all(venue, feed, to, from) as Record<string, unknown>[]
    return rows.map((row) => ({
      id: String(row.id), venue: String(row.venue) as DataCoverageInterval['venue'],
      feed: String(row.feed) as DataCoverageInterval['feed'], startedAt: Number(row.started_at),
      endedAt: row.ended_at === null ? null : Number(row.ended_at), details: decode(String(row.details_json)),
    }))
  }
}

export class OpportunityRepository {
  constructor(private readonly database: DatabaseSync) {}

  save(opportunity: OpportunitySnapshot): void {
    this.database.prepare(`
      INSERT INTO opportunity_snapshots (id, kind, canonical_asset, computed_at, classification,
        gross_edge_pct, net_edge_pct, stale, payload_json, quality_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET computed_at=excluded.computed_at, classification=excluded.classification,
        gross_edge_pct=excluded.gross_edge_pct, net_edge_pct=excluded.net_edge_pct,
        stale=excluded.stale, payload_json=excluded.payload_json, quality_json=excluded.quality_json
    `).run(
      opportunity.id, opportunity.kind, opportunity.canonicalAsset, timestamp(opportunity.computedAt, 'computedAt'),
      opportunity.classification, opportunity.grossEdgePct, opportunity.netEdgePct, opportunity.stale ? 1 : 0,
      encode(opportunity.payload), encode(opportunity.quality),
    )
  }

  latest(kind: OpportunitySnapshot['kind'], limit = 100): OpportunitySnapshot[] {
    const rows = this.database.prepare('SELECT * FROM opportunity_snapshots WHERE kind = ? ORDER BY computed_at DESC LIMIT ?').all(kind, Math.max(0, limit)) as Record<string, unknown>[]
    return rows.map((row) => ({
      id: String(row.id), kind: String(row.kind) as OpportunitySnapshot['kind'], canonicalAsset: String(row.canonical_asset),
      computedAt: Number(row.computed_at), classification: String(row.classification) as OpportunitySnapshot['classification'],
      grossEdgePct: row.gross_edge_pct === null ? null : Number(row.gross_edge_pct), netEdgePct: row.net_edge_pct === null ? null : Number(row.net_edge_pct),
      stale: Boolean(row.stale), payload: decode(String(row.payload_json)), quality: decode(String(row.quality_json)),
    }))
  }
}

function alertRuleFromRow(row: Record<string, unknown>): AlertRule {
  return {
    id: String(row.id), type: String(row.type) as AlertRule['type'], enabled: Boolean(row.enabled),
    symbol: row.symbol === null ? null : String(row.symbol), venue: row.venue === null ? null : String(row.venue) as AlertRule['venue'],
    parameters: decode(String(row.parameters_json)) as Record<string, unknown>,
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }
}

function alertEventFromRow(row: Record<string, unknown>): AlertEvent {
  return {
    id: String(row.id), ruleId: row.rule_id === null ? null : String(row.rule_id), type: String(row.type) as AlertEvent['type'],
    symbol: row.symbol === null ? null : String(row.symbol), venue: row.venue === null ? null : String(row.venue) as AlertEvent['venue'],
    status: String(row.status) as AlertEvent['status'], payload: decode(String(row.payload_json)) as Record<string, unknown>,
    createdAt: Number(row.created_at), triggeredAt: Number(row.triggered_at),
    acknowledgedAt: row.acknowledged_at === null ? null : Number(row.acknowledged_at),
  }
}

export class AlertRepository {
  constructor(private readonly database: DatabaseSync) {}

  createRule(rule: AlertRule): AlertRule {
    this.database.prepare(`
      INSERT INTO alert_rules (id, type, enabled, symbol, venue, parameters_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(rule.id, rule.type, rule.enabled ? 1 : 0, rule.symbol, rule.venue, encode(rule.parameters),
      timestamp(rule.createdAt, 'createdAt'), timestamp(rule.updatedAt, 'updatedAt'))
    return this.getRule(rule.id)!
  }

  updateRule(id: string, patch: Partial<Pick<AlertRule, 'type' | 'enabled' | 'symbol' | 'venue' | 'parameters'>>, updatedAt: number): AlertRule | null {
    const existing = this.getRule(id)
    if (!existing) return null
    const next = { ...existing, ...patch, id, updatedAt }
    this.database.prepare(`
      UPDATE alert_rules SET type = ?, enabled = ?, symbol = ?, venue = ?, parameters_json = ?, updated_at = ? WHERE id = ?
    `).run(next.type, next.enabled ? 1 : 0, next.symbol, next.venue, encode(next.parameters), timestamp(updatedAt, 'updatedAt'), id)
    return this.getRule(id)
  }

  deleteRule(id: string): boolean {
    return Number(this.database.prepare('DELETE FROM alert_rules WHERE id = ?').run(id).changes) > 0
  }

  getRule(id: string): AlertRule | null {
    const row = this.database.prepare('SELECT * FROM alert_rules WHERE id = ?').get(id) as Record<string, unknown> | undefined
    return row ? alertRuleFromRow(row) : null
  }

  listRules(enabledOnly = false): AlertRule[] {
    const rows = (enabledOnly
      ? this.database.prepare('SELECT * FROM alert_rules WHERE enabled = 1 ORDER BY created_at, id').all()
      : this.database.prepare('SELECT * FROM alert_rules ORDER BY created_at, id').all()) as Record<string, unknown>[]
    return rows.map(alertRuleFromRow)
  }

  recordEvent(event: AlertEvent): boolean {
    const result = this.database.prepare(`
      INSERT INTO alert_events (id, rule_id, type, symbol, venue, status, payload_json, created_at, triggered_at, acknowledged_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING
    `).run(event.id, event.ruleId, event.type, event.symbol, event.venue, event.status, encode(event.payload),
      timestamp(event.createdAt, 'createdAt'), timestamp(event.triggeredAt, 'triggeredAt'), event.acknowledgedAt)
    return Number(result.changes) > 0
  }

  listEvents(input: { limit?: number; status?: AlertEvent['status'] } = {}): AlertEvent[] {
    const limit = Math.max(0, input.limit ?? 100)
    const rows = (input.status
      ? this.database.prepare('SELECT * FROM alert_events WHERE status = ? ORDER BY triggered_at DESC LIMIT ?').all(input.status, limit)
      : this.database.prepare('SELECT * FROM alert_events ORDER BY triggered_at DESC LIMIT ?').all(limit)) as Record<string, unknown>[]
    return rows.map(alertEventFromRow)
  }

  acknowledge(eventId: string, acknowledgedAt: number): AlertEvent | null {
    this.database.prepare(`
      UPDATE alert_events SET status = 'ACKNOWLEDGED', acknowledged_at = ? WHERE id = ?
    `).run(timestamp(acknowledgedAt, 'acknowledgedAt'), eventId)
    const row = this.database.prepare('SELECT * FROM alert_events WHERE id = ?').get(eventId) as Record<string, unknown> | undefined
    return row ? alertEventFromRow(row) : null
  }
}

export class MaintenanceRepository {
  constructor(private readonly storage: StorageDatabase) {}

  capacity() { return sampleCapacity(this.storage.path) }

  prune(policy: RetentionPolicy): RetentionResult {
    const startedAt = Date.now()
    const limit = Math.max(1, Math.floor(policy.batchSize))
    const run = (sql: string, before: number) => this.storage.transaction(() =>
      Number(this.storage.connection().prepare(sql).run(timestamp(before, 'retentionBefore'), limit).changes))
    const candles = run(`
      DELETE FROM candles_15m WHERE (instrument_id, open_at) IN (
        SELECT instrument_id, open_at FROM candles_15m WHERE close_at < ? ORDER BY close_at LIMIT ?
      )
    `, policy.candleBefore)
    const marketSnapshots = run(`
      DELETE FROM market_snapshots WHERE id IN (
        SELECT id FROM market_snapshots WHERE computed_at < ? ORDER BY computed_at LIMIT ?
      )
    `, policy.candleBefore)
    const liquidations = run(`
      DELETE FROM market_structure_observations WHERE id IN (
        SELECT id FROM market_structure_observations
        WHERE observation_type = 'LIQUIDATION' AND known_at < ? ORDER BY known_at LIMIT ?
      )
    `, policy.liquidationBefore)
    const marketStructure = run(`
      DELETE FROM market_structure_observations WHERE id IN (
        SELECT id FROM market_structure_observations
        WHERE observation_type <> 'LIQUIDATION' AND known_at < ? ORDER BY known_at LIMIT ?
      )
    `, policy.marketStructureBefore)
    const venueHealth = run(`
      DELETE FROM venue_health WHERE (venue, observed_at) IN (
        SELECT venue, observed_at FROM venue_health WHERE observed_at < ? ORDER BY observed_at LIMIT ?
      )
    `, policy.venueHealthBefore)
    const stressDiagnostics = run(`
      DELETE FROM stress_diagnostics WHERE id IN (
        SELECT id FROM stress_diagnostics WHERE known_at < ? ORDER BY known_at LIMIT ?
      )
    `, policy.stressDiagnosticBefore)
    this.storage.connection().exec('PRAGMA optimize')
    this.storage.connection().prepare('PRAGMA wal_checkpoint(PASSIVE)').get()
    return {
      startedAt, completedAt: Date.now(),
      deleted: { candles, marketSnapshots, marketStructure, liquidations, venueHealth, stressDiagnostics },
    }
  }
}

export function createStorageRepositories(storage: StorageDatabase): StorageRepositories {
  const database = storage.connection()
  return {
    schemaVersion: storage.schemaVersion,
    transaction: operation => storage.transaction(operation),
    instruments: new InstrumentRepository(database), exchangeMetadata: new ExchangeMetadataRepository(database),
    candles: new CandleRepository(storage), marketSnapshots: new MarketSnapshotRepository(database),
    stressDiagnostics: new StressDiagnosticRepository(database), events: new EventRepository(database),
    eventSnapshots: new EventSnapshotRepository(database), eventSymbols: new EventSymbolRepository(storage),
    watchlists: new WatchlistRepository(storage),
    marketStructure: new MarketStructureRepository(database, storage), venueHealth: new VenueHealthRepository(database),
    coverageIntervals: new DataCoverageIntervalRepository(database),
    opportunities: new OpportunityRepository(database), alerts: new AlertRepository(database),
    maintenance: new MaintenanceRepository(storage),
  }
}
