import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

export interface Migration {
  version: number
  name: string
  sql: string
}

export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: 'backend_foundation',
    sql: `
      CREATE TABLE instruments (
        id INTEGER PRIMARY KEY,
        canonical_id TEXT NOT NULL UNIQUE,
        venue TEXT NOT NULL,
        venue_symbol TEXT NOT NULL,
        base TEXT NOT NULL,
        quote TEXT NOT NULL,
        settle_asset TEXT NOT NULL,
        market_type TEXT NOT NULL,
        contract_type TEXT NOT NULL,
        contract_multiplier REAL,
        price_tick REAL,
        quantity_step REAL,
        status TEXT NOT NULL,
        metadata_json TEXT,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL,
        UNIQUE (venue, venue_symbol)
      ) STRICT;
      CREATE INDEX instruments_venue_status_idx ON instruments (venue, status);
      CREATE INDEX instruments_last_seen_at_idx ON instruments (last_seen_at);

      CREATE TABLE exchange_metadata (
        venue TEXT NOT NULL,
        metadata_key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        observed_at INTEGER NOT NULL,
        PRIMARY KEY (venue, metadata_key)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX exchange_metadata_observed_at_idx ON exchange_metadata (observed_at);

      CREATE TABLE candles_15m (
        instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
        open_at INTEGER NOT NULL,
        close_at INTEGER NOT NULL,
        open REAL NOT NULL,
        high REAL NOT NULL,
        low REAL NOT NULL,
        close REAL NOT NULL,
        base_volume REAL NOT NULL,
        quote_volume REAL NOT NULL,
        taker_buy_base REAL NOT NULL,
        trade_count INTEGER,
        known_at INTEGER NOT NULL,
        ingested_at INTEGER NOT NULL,
        PRIMARY KEY (instrument_id, open_at)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX candles_15m_close_at_idx ON candles_15m (close_at);
      CREATE INDEX candles_15m_known_at_idx ON candles_15m (known_at);

      CREATE TABLE market_snapshots (
        id TEXT PRIMARY KEY,
        computed_at INTEGER NOT NULL,
        stale INTEGER NOT NULL CHECK (stale IN (0, 1)),
        coverage_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX market_snapshots_computed_at_idx ON market_snapshots (computed_at DESC);

      CREATE TABLE stress_diagnostics (
        id INTEGER PRIMARY KEY,
        bar_open_at INTEGER NOT NULL,
        bar_close_at INTEGER NOT NULL,
        known_at INTEGER NOT NULL,
        coverage_pct REAL NOT NULL,
        conditions_met INTEGER NOT NULL,
        stress_active INTEGER NOT NULL CHECK (stress_active IN (0, 1)),
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        UNIQUE (bar_open_at, known_at)
      ) STRICT;
      CREATE INDEX stress_diagnostics_known_at_idx ON stress_diagnostics (known_at DESC);

      CREATE TABLE events (
        id TEXT PRIMARY KEY,
        event_onset_at INTEGER NOT NULL,
        event_detected_at INTEGER NOT NULL,
        stress_peak_at INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'CLOSED')),
        coverage_json TEXT NOT NULL,
        stress_diagnostics_json TEXT NOT NULL,
        anchors_json TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        closed_at INTEGER
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX events_detected_at_idx ON events (event_detected_at DESC);
      CREATE INDEX events_status_idx ON events (status, event_detected_at DESC);

      CREATE TABLE event_snapshots (
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        snapshot_kind TEXT NOT NULL,
        computed_at INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        coverage_json TEXT NOT NULL,
        PRIMARY KEY (event_id, snapshot_kind, computed_at)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX event_snapshots_computed_at_idx ON event_snapshots (computed_at DESC);

      CREATE TABLE watchlists (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT, WITHOUT ROWID;
      CREATE TABLE watchlist_items (
        watchlist_id TEXT NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        position INTEGER NOT NULL,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (watchlist_id, symbol),
        UNIQUE (watchlist_id, position)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX watchlist_items_symbol_idx ON watchlist_items (symbol);

      CREATE TABLE market_structure_observations (
        id INTEGER PRIMARY KEY,
        instrument_id INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
        venue TEXT NOT NULL,
        observation_type TEXT NOT NULL,
        exchange_timestamp INTEGER,
        interval_start INTEGER,
        interval_end INTEGER,
        known_at INTEGER NOT NULL,
        ingested_at INTEGER NOT NULL,
        value_json TEXT NOT NULL,
        quality_json TEXT NOT NULL,
        UNIQUE (instrument_id, observation_type, known_at)
      ) STRICT;
      CREATE INDEX market_structure_instrument_known_idx ON market_structure_observations (instrument_id, known_at DESC);
      CREATE INDEX market_structure_type_known_idx ON market_structure_observations (observation_type, known_at DESC);

      CREATE TABLE venue_health (
        venue TEXT NOT NULL,
        observed_at INTEGER NOT NULL,
        state TEXT NOT NULL,
        last_successful_at INTEGER,
        failure_count INTEGER NOT NULL,
        details_json TEXT NOT NULL,
        PRIMARY KEY (venue, observed_at)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX venue_health_observed_at_idx ON venue_health (observed_at DESC);

      CREATE TABLE opportunity_snapshots (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        canonical_asset TEXT NOT NULL,
        computed_at INTEGER NOT NULL,
        classification TEXT NOT NULL CHECK (classification IN ('THEORETICAL', 'ACTIONABLE')),
        gross_edge_pct REAL,
        net_edge_pct REAL,
        stale INTEGER NOT NULL CHECK (stale IN (0, 1)),
        payload_json TEXT NOT NULL,
        quality_json TEXT NOT NULL
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX opportunities_kind_computed_idx ON opportunity_snapshots (kind, computed_at DESC);
      CREATE INDEX opportunities_asset_computed_idx ON opportunity_snapshots (canonical_asset, computed_at DESC);
    `,
  },
  {
    version: 2,
    name: 'event_symbol_continuity',
    sql: `
      CREATE TABLE event_symbol_snapshots (
        event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        computed_at INTEGER NOT NULL,
        payload_json TEXT NOT NULL,
        coverage_json TEXT NOT NULL,
        PRIMARY KEY (event_id, symbol)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX event_symbol_snapshots_computed_at_idx ON event_symbol_snapshots (computed_at DESC);
      CREATE INDEX event_symbol_snapshots_symbol_idx ON event_symbol_snapshots (symbol, computed_at DESC);
    `,
  },
  {
    version: 3,
    name: 'alert_core',
    sql: `
      CREATE TABLE alert_rules (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL,
        enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
        symbol TEXT,
        venue TEXT,
        parameters_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX alert_rules_enabled_type_idx ON alert_rules (enabled, type);
      CREATE INDEX alert_rules_symbol_idx ON alert_rules (symbol) WHERE symbol IS NOT NULL;

      CREATE TABLE alert_events (
        id TEXT PRIMARY KEY,
        rule_id TEXT REFERENCES alert_rules(id) ON DELETE SET NULL,
        type TEXT NOT NULL,
        symbol TEXT,
        venue TEXT,
        status TEXT NOT NULL CHECK (status IN ('TRIGGERED', 'ACKNOWLEDGED')),
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        triggered_at INTEGER NOT NULL,
        acknowledged_at INTEGER
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX alert_events_triggered_at_idx ON alert_events (triggered_at DESC);
      CREATE INDEX alert_events_status_triggered_idx ON alert_events (status, triggered_at DESC);
      CREATE INDEX alert_events_rule_triggered_idx ON alert_events (rule_id, triggered_at DESC);
    `,
  },
  {
    version: 4,
    name: 'data_coverage_intervals',
    sql: `
      CREATE TABLE data_coverage_intervals (
        id TEXT PRIMARY KEY,
        venue TEXT NOT NULL,
        feed TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        details_json TEXT NOT NULL,
        CHECK (ended_at IS NULL OR ended_at >= started_at)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX data_coverage_venue_feed_started_idx
        ON data_coverage_intervals (venue, feed, started_at);
      CREATE INDEX data_coverage_open_idx
        ON data_coverage_intervals (venue, feed) WHERE ended_at IS NULL;
    `,
  },
  {
    version: 5,
    name: 'candle_taker_quote',
    sql: 'ALTER TABLE candles_15m ADD COLUMN taker_buy_quote REAL',
  },
]

const checksum = (migration: Migration) => createHash('sha256').update(`${migration.version}:${migration.name}:${migration.sql}`).digest('hex')

export function migrate(database: DatabaseSync, now = Date.now()): number {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at INTEGER NOT NULL
    ) STRICT;
  `)
  const appliedRows = database.prepare('SELECT version, checksum FROM schema_migrations ORDER BY version').all() as { version: number; checksum: string }[]
  // Validate the complete migration chain before attempting any upgrade.
  for (const [index, row] of appliedRows.entries()) {
    if (migrations[index]?.version !== row.version) {
      throw new Error(`Unsupported storage migration sequence at version ${row.version}`)
    }
  }
  const applied = new Map(appliedRows.map((row) => [row.version, row.checksum]))
  for (const migration of migrations) {
    const expected = checksum(migration)
    const existing = applied.get(migration.version)
    if (existing && existing !== expected) throw new Error(`Storage migration ${migration.version} checksum mismatch`)
    if (existing) continue
    database.exec('BEGIN IMMEDIATE')
    try {
      database.exec(migration.sql)
      database.prepare('INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)')
        .run(migration.version, migration.name, expected, now)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
  }
  return migrations.at(-1)?.version ?? 0
}
