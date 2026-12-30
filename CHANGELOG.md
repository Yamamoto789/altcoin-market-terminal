# Changelog

## Unreleased · Market regime V2

- Separate multi-horizon market observations, drawdown recovery and contract evidence (#69, #70, #75). Preserve phase re-entry and missing samples (#72).
- Show aligned relative 1h momentum on the event map, share tied ranks, correct bucket edges and exclude undefined correlations and overlapping quintiles (#71, #73, #74).
- New computations report `recovery-2`. API v1 and SQLite schema 5 remain. The terminal requests [view=2](docs/API.md#recovery-2-views) on three event resources. Upgrade the client and server together. Existing archived payloads and frozen research results remain unchanged.

## v1.0.2 — Long-event performance and recovery coverage

- Reduce peak memory and main-thread stalls during long rebuilds. Run the isolated 500-contract benchmark with 500 or 2,880 bars (#50).
- Compress large event snapshots, report disk space and database growth in Operations, and warn below a configurable free-space threshold. No event history is automatically deleted (#51).
- Report stress waves during research cooldown separately. Detection, evaluation times and Frozen V1 results remain unchanged (#52).
- Show the event cohort, exclusions and current market coverage separately in English, Traditional Chinese and Simplified Chinese (#53).

**Upgrade** — Stop and back up before upgrading. API v1, recovery-1 and SQLite schema 5 remain in use. This version reads legacy JSON and compressed snapshots. Restore the matching pre-upgrade backup before running older binaries.

[Operations](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.2/docs/OPERATIONS.md) · [繁體中文](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.2/docs/OPERATIONS_ZH.md) · [简体中文](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.2/docs/OPERATIONS_ZH_CN.md)

## v1.0.1 — Altcoin Market Terminal

- Rename the application, repository, npm package and Docker image to Altcoin Market Terminal (AMT). The new image is `altcoin-market-terminal:v1.0.1`.
- Add Simplified Chinese throughout the terminal, refresh Traditional Chinese trading terminology and preserve existing language preferences.
- Open the live demo in [English](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/overview), [繁體中文](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-TW#/overview) or [简体中文](https://yamamoto789.github.io/altcoin-market-terminal/?lang=zh-CN#/overview).
- Stream Binance public tickers with REST fallback. The browser analyzes up to 48 eligible altcoin perpetuals and two benchmarks using closed 15-minute candles. The release web archive continues to use the full backend.
- Keep API v1, recovery-1 and SQLite schema 5. Existing database paths, settings and Docker volumes remain compatible. Back up before upgrading.

[Installation](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.1/docs/OPERATIONS.md) · [繁體中文](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.1/docs/OPERATIONS_ZH.md) · [简体中文](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.1/docs/OPERATIONS_ZH_CN.md)

## v1.0.0 — Stable research terminal

- Introduce the original interactive demo with generated data. Both READMEs now link annotated examples to the corresponding terminal views.
- Publish a 1.x compatibility policy and bilingual installation, backup, upgrade, rollback and troubleshooting guides. Node.js 26 is the supported runtime.
- Expose software, API, recovery model and SQLite versions at `GET /api/version`. New research summaries identify the software and model independently of Frozen V1.
- Reject unknown migration sequences and include SQLite availability in Docker health checks. Fix chart cleanup when leaving a symbol.
- Check bilingual demo navigation in CI and deploy a separate static build on GitHub Pages. The release web archive still uses the live API.

**Upgrade from 0.5.0** — Stop the service and back up data and settings first. Schema 5 and existing configuration are retained. For rollback, restore matching data and binaries. See the [operator guide](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.0/docs/OPERATIONS.md) or [繁體中文維運手冊](https://github.com/Yamamoto789/altcoin-market-terminal/blob/v1.0.0/docs/OPERATIONS_ZH.md).

The recovery definitions are unchanged. This software release includes no new trading-performance or out-of-sample claim.

## v0.5.0 — Recovery, data quality and reliability

- Add keyboard navigation, clearer data freshness, bilingual table layouts
  and explicit unavailable states for archived data.
- Verify changes in GitHub Actions. Publish a web bundle, Linux amd64 API
  image and SHA-256 checksums for validated version tags.
- Archive aligned market-structure observations with each event snapshot.
- Use estimated round-trip costs for cross-exchange net edge and alerts.
  Report single-leg unwind stress separately.
- Add an offline research preflight and an isolated public-feed soak test.
- Keep event identity through low confirmation, rolling history and restart. Run
  recovery analysis in a worker, recover missing candle ranges and publish
  readiness from aligned market coverage.
- Load live data by default, label demo data, retain snapshot timestamps and use
  independent watchlist updates per symbol. Validate alert rules and crossings.
- Persist quote-side taker volume with SQLite migration 5. Require continuous
  market-structure windows and track WebSocket silence and reconnects.
- Align order-book fills by base quantity, check quote timing and report missing
  fees, incompatible funding windows and depth limitations.
- Rebuild historical universes with pre-event data and count only observed
  outcomes. Keep the original Frozen V1 results separate from diagnostic runs.
- Run bounded retention hourly and include always-on market snapshots in the
  candle retention window. Event archives and research outputs stay separate.

### Upgrade notes

- Back up the SQLite database before upgrading. Migration 5 runs at startup.
- Review cross-exchange alert thresholds. Net edge now includes modeled exit
  and funding costs. The default holding period is 60 minutes.
- Historical structure remains unavailable for events without aligned records.
  The original Frozen V1 research results are unchanged.
- Use `docker load -i api-linux-amd64.tar.gz` for the API image. Extract
  `web.tar.gz` into the static web root and proxy `/api` to the API server.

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
