# Backend Completion Status

This append-only milestone ledger tracks the long-running backend completion goal on
`feat/v1-backend-completion`. Completed milestone entries are historical records and
must not be rewritten; corrections are appended as new notes.

## Current Milestone

**Milestone 2 — Always-On Market Monitor**

## Completed

### 2026-08-24 — Baseline audit

- Confirmed clean working tree on `feat/v1-backend-completion` at `cfbf858` (`v0.1.1`).
- Read the required architecture, model, research, handoff, server, domain, research,
  data-repository, package, and environment contracts.
- Confirmed HTTP reads use the current atomic `SnapshotService` state and do not fetch
  exchange data.
- Confirmed the watchlist is process-memory-only and arbitrage is a blanket HTTP 501.
- Confirmed Node `v26.0.0` provides built-in `node:sqlite` (SQLite `3.53.0`).
- `npm ci`: PASS (330 packages, 0 vulnerabilities).
- Untouched baseline `npm run verify`: PASS.
- Recorded the protected Frozen V1 spec SHA-256:
  `aa2b8cb51a06b963a0c609c169ec913d0a8f65a6b3ec02f736ac433a8274ccb6`.
- Primary OOS remains 21 detected / 21 usable, median event IC
  `-0.0823722457`, median top-bottom spread `-1.2912406486%`,
  `FAILED_TO_REPLICATE`.

### 2026-08-24 — Milestone 1: Backend foundation + durable storage

- Added built-in `node:sqlite` storage with WAL, foreign keys, bounded busy timeout,
  integrity checking, checksum-validated deterministic startup migrations, and
  explicit non-destructive corruption handling.
- Added normalized, indexed persistence for instruments, exchange metadata, closed
  15m candles, market snapshots, stress diagnostics, events, event snapshots,
  watchlists, market-structure observations, venue health, and opportunities.
- Integrated centralized collection and atomic snapshot publication with storage;
  API GETs still read the current in-memory snapshot and never fetch exchanges.
- Made the existing watchlist API restart-safe with a transactional ordered list.
- Added `docs/STORAGE.md`, environment configuration, health degradation metadata,
  and deterministic migration/restart/rollback/corruption tests.
- `npm run verify`: PASS.
- `npm run smoke:binance`: PASS (527 active USDT perpetuals; 523 ranking universe;
  ticker and closed-kline samples valid).
- Design freeze: intact. Frozen V1 hashes: unchanged. Primary OOS not rerun.

## In Progress

- Always-on closed-15m market calculations that do not require an active event.
- Separate always-on snapshot state and API routes for status, breadth, symbols,
  and stress diagnostics.

## Blockers

- None.

## Decisions

- Use built-in `node:sqlite`; the installed runtime supports it, so no third-party
  SQLite dependency is warranted.
- Store timestamps as UTC epoch milliseconds in SQLite `INTEGER` columns, matching
  the existing API contract.
- Keep current API responses in memory; persistence supports continuity, history,
  research, monitoring, alerts, and multi-venue data.
- Treat missing market data as `NULL`, never a fabricated zero.
- Do not modify Frozen V1 specs, outputs, detector semantics, or research hypotheses.

## Test Status

| Check | Status | Last run |
|---|---|---|
| `npm ci` | PASS | 2026-08-24 |
| `npm run verify` | PASS (Milestone 1) | 2026-08-24 |
| Storage migrations | PASS | 2026-08-24 |
| Restart persistence | PASS | 2026-08-24 |
| `npm run smoke:binance` | PASS | 2026-08-24 |

## Next Action

Implement and deterministically verify the always-on market snapshot and APIs while
preserving the existing no-event and active-event contracts.
