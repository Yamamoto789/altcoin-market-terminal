# Changelog

## v0.4.0 — Full Research & Market Structure Terminal

### Added

- Built-in SQLite durable storage with checksum-validated startup migrations,
  WAL, normalized history tables, indexed timestamps/instruments, and repository
  abstractions.
- Restart persistence for watchlists, events, market snapshots, stress diagnostics,
  candles, market-structure observations, venue health, and opportunity snapshots.
- Deterministic storage migration, rollback, corruption, and restart tests in
  ordinary `npm run verify`.
- Always-on closed-candle market status, breadth, symbol, and stress APIs that do
  not require an active deleveraging event.
- Descriptive return/drawdown distributions, EMA breadth and distance, 24h volume,
  candle taker-flow, coverage, and detector-condition metadata with explicit nulls.
- Restart-safe event archive and latest overview, rotation, map, and symbol-detail
  reads, including `GET /api/events/:id` and a read-only GET rotation endpoint beside
  the existing backward-compatible POST contract.
- Durable alert-rule and alert-event core with CRUD, acknowledgement, idempotent
  crossing evaluation, watchlist entry/exit triggers, and preserved audit events.
- Official Binance OI, funding, live-liquidation, and closed-kline taker-flow
  normalization, bounded centralized collection, persistence, and cached APIs.
- Deterministic market-structure state classification and point-in-time Research V2
  coverage pipeline, kept separate from Frozen V1. The six descriptive states are
  risk rebuild, short covering, leveraged chase, failed recovery, neutral, and
  incomplete.
- Public Binance, OKX, Bybit, and Hyperliquid normalized adapters plus resilient
  WebSocket feeds, slower REST capability refresh, and venue failure isolation.
- Same-unit relative value, bounded depth/VWAP/slippage, fee-aware opportunity
  scanning, theoretical/actionable-quality semantics, persistence, and alerts.
- Completed English and Traditional Chinese terminal workspaces for Overview,
  Market Structure, Rotation, Market Map, Basis, Funding, Arbitrage, Watchlist,
  Alerts, Venue Health, Operations, Event History, Symbol Detail, and Opportunity
  Detail.
- Added Open Interest, Funding, Liquidations, and closed-candle Taker/Aggressor Flow
  views with explicit coverage, freshness, missing-data, and unsupported semantics.
- Added Relative Value, Basis, Funding Comparison, and the Arbitrage Opportunity
  Scanner across the normalized Binance, OKX, Bybit, and Hyperliquid domain using
  isolated public REST and WebSocket feeds.
- Added bounded order-book depth, VWAP, and slippage ladders and explicit
  `THEORETICAL` versus `ACTIONABLE` input-quality classifications.
- Completed typed API, consolidated data quality, per-origin pacing/retry/circuits,
  bounded storage retention, read-only profiling, and structured operations state.
- Direct and non-root Docker single-VPS deployment paths with persistent SQLite,
  readiness healthcheck, graceful shutdown, security audit, and no execution scope.

### Scope and research status

- This release has no trade execution, order placement, private-account dependency,
  authenticated trading, position management, or automatic execution capability.
- `ACTIONABLE` means the required observed inputs and modeled costs are available;
  it does not mean guaranteed profit, a fill guarantee, or a trading recommendation.
- Market Structure states are deterministic descriptive classifications, not
  validated Alpha.
- Frozen V1 remains unchanged. Its Primary OOS conclusion remains
  `FAILED_TO_REPLICATE`; it was not rerun for this release.
- Research V2 remains a point-in-time coverage and descriptive framework where
  historical derivatives data is insufficient. It does not amend Frozen V1 or make
  a new predictive claim.

## v0.1.1 — No-event UX and bilingual UI

Design frozen as `design-v0.1.1`. See
[`handoff/DESIGN_FREEZE_v0.1.1.md`](handoff/DESIGN_FREEZE_v0.1.1.md).

### Fixed

- A healthy backend with no qualifying deleveraging event no longer renders as
  an indefinite loading skeleton. `event === null` and `modelReady === false`
  are normal monitoring states, not loading states.

### Added

- Four distinct application states: `INITIALIZING`, `NO_ACTIVE_EVENT`,
  `ACTIVE_EVENT`, `ERROR`.
- Independent display of data-feed health, active-event state, and recovery-model
  status.
- A no-event monitoring screen carrying live feed, universe, coverage and the
  latest stress candidate against the production event criteria.
- Terminal empty states for Rotation and Market Map, event-relative by
  definition and explicitly labelled as such.
- A real error state, separate from no-event, with a concise cause, a retry
  action, feed status, and the last complete snapshot frozen and labelled.
- Traditional Chinese (`zh-TW`) alongside English, with a compact top-bar
  selector on every route. English remains the default and the selected locale
  persists across refreshes.

### Unchanged

- All ACTIVE_EVENT views. The v0.1.0 active-event artboard is preserved
  byte-for-byte as the regression baseline.
- Backend model, event detector, research pipeline and Frozen V1 artifacts.

## v0.1.0 — Research MVP

### Added

- React market-monitoring terminal.
- Binance USDT-M Futures backend using public market data.
- Cross-sectional breadth event detector.
- FOMO high, wick low, structural low, and recovery engine.
- EMA20/EMA200 structure engine.
- Overview, Rotation, Symbol Detail, and Market Map interfaces.
- Historical event replay and point-in-time research universe.
- Multi-event, event-equal factor validation.
- Pre-registered Frozen V1 OOS process and compact integrity artifacts.
- `HistoricalFeatureMatrix` optimization with exact legacy regression coverage.

### Research result

Frozen V1's primary Recovery Slope 2h hypothesis failed to replicate out of sample. The secondary retention/EMA-hold hypothesis also failed. The terminal remains a descriptive monitoring and research system, not a validated trading strategy.

### Not included

- Trade execution.
- Open interest.
- Funding.
- Liquidation feeds.
- Multi-exchange arbitrage.
