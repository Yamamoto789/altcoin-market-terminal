# Durable Storage

The backend uses the built-in `node:sqlite` database supplied by the supported
Node.js runtime. SQLite is a durable history and continuity layer; the latest
completed `SnapshotService` state remains the fast path for HTTP reads.

## Configuration

- `DATABASE_PATH` defaults to `.data/deleveraging-monitor.sqlite`.
- `DATABASE_BUSY_TIMEOUT_MS` defaults to `5000`.
- Database, WAL, and shared-memory files are ignored by Git.

The production data directory must be writable and should live on a persistent
volume. All persisted timestamps are UTC epoch milliseconds, matching the API.

## Startup and safety

Startup opens the database, enables foreign keys, configures a bounded busy
timeout, requests WAL journaling, uses `synchronous=NORMAL`, and runs
`PRAGMA quick_check`. Versioned migrations run inside `BEGIN IMMEDIATE`
transactions and their SHA-256 checksums are validated on every startup.

The backend never deletes or silently recreates a database that fails to open or
fails integrity checking. It reports storage as disabled and continues serving
the in-memory market monitor. `/api/health` exposes whether persistence is enabled
and its latest write error.

## Schema

Migration 1 creates normalized tables and timestamp/instrument indexes for:

- instruments and exchange metadata;
- closed 15-minute candles;
- market snapshots and stress diagnostics;
- events and event snapshots;
- watchlists and ordered watchlist items;
- market-structure observations;
- venue-health observations;
- relative-value/arbitrage opportunity snapshots.

Migration 2 adds one bounded latest-detail row per event and symbol. It overwrites
that row on the next atomic event snapshot instead of appending a new full candle
payload every 15 minutes, preserving restart continuity without unbounded detail
snapshot growth.

Migration 3 adds alert rules and immutable trigger events with indexes for enabled
rule lookup, trigger history, status, and acknowledgement. Deleting a rule uses
`ON DELETE SET NULL` so the historical alert event remains auditable.

Migration 4 adds explicit feed-coverage intervals. The Binance liquidation
collector starts and closes one interval per WebSocket session. Abruptly abandoned
open intervals are closed conservatively at their start on the next collector
startup, preventing downtime from being misrepresented as zero-event coverage.

Migration 5 adds nullable `candles_15m.taker_buy_quote`. Existing rows keep their
original values. On first load, missing quote-side flow in the latest 96 bars
triggers a REST refresh for that window. The aggregate uses only complete symbols.

JSON columns retain source-specific or evolving payload detail beside normalized
identity, timestamp, status, and quality fields. Missing financial values remain
SQL `NULL`; they are not converted to zero.

## Write path

Exchange collection writes instruments and closed candles after centralized
collection. Atomic snapshot publication persists the event, overview, rotation,
map, anchors, coverage, and stress diagnostics. API GET requests do not write,
fetch exchange data, or scan large historical tables. Watchlist writes use one
bounded transaction and survive restart.

## Verification

```bash
npm run test:storage
```

The deterministic test uses a temporary on-disk database and verifies migration
idempotence, WAL, foreign keys, indexes, rollback, all repository families,
watchlist/event/market-structure restart continuity, `null` preservation, and
explicit corruption handling. It does not use the Internet.

## Repeated ingestion and replay

The candle repository keeps prepared range and upsert statements per connection.
Overlapping REST sweeps preserve the existing `ingested_at` for an unchanged
candle. It records when that version of the row was stored. Corrections to prices,
volumes, trade counts, closing or known-at timestamps update the row, including
changes between missing values and zero. Market, event and symbol snapshots skip
identical conflict updates. New timestamps still persist according to the existing
archive keys. These changes use schema 5 and the existing snapshot codec.
