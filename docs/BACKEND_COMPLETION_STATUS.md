# Backend Completion Status

This append-only milestone ledger tracks the long-running backend completion goal on
`feat/v1-backend-completion`. Completed milestone entries are historical records and
must not be rewritten; corrections are appended as new notes.

## Current Milestone

**COMPLETE — Milestones 1–20 verified**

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

### 2026-08-24 — Milestone 2: Always-on market monitor

- Added a separate closed-15m always-on snapshot built before event-relative
  recovery analysis, so healthy `Event = NONE` state remains populated.
- Added cached APIs for market status, breadth, symbol list/detail, and stress.
- Added current cross-sectional return/drawdown median, P25, P10, threshold
  breadth, EMA20/EMA200 breadth and distances, EMA alignment, 24h volume, candle
  taker flow, stress candidate, detector condition count, coverage, quality,
  `computedAt`, and `stale` semantics.
- Preserved `modelReady = false` and null event-relative Recovery under no event.
- Deterministic calculation/API tests and full `npm run verify`: PASS.
- Live no-event backend: PASS — 523/523 computed symbols, 100% coverage, inactive
  stress with 0/2 conditions, storage healthy, current timestamp/schema valid.
- Eight repeated market GETs left the Binance request counter unchanged at 527,
  confirming reads use the completed cache rather than exchange calls.
- Live persistence contained 527 instruments, 109,725 closed candles, and one
  always-on snapshot. Temporary smoke database was removed after verification.

### 2026-08-24 — Milestone 3: Event history

- Extended durable event lifecycle records with bounded latest per-symbol detail
  continuity and indexed migration 2.
- Made `/api/events` work with no current event and after backend restart.
- Added `GET /api/events/:id` and a GET rotation read beside the existing POST
  filter contract; overview, rotation, map, and symbol routes transparently use
  the atomic snapshot for the current event or SQLite for historical events.
- Preserved full `eventOnsetAt`, `eventDetectedAt`, and `stressPeakAt` values;
  retrospective onset is never substituted for detection information time.
- Added deterministic restart API verification for archive list/detail, overview,
  GET/POST rotation, sector map, symbol detail, and null active event.
- `npm run verify`: PASS. Frozen V1 and design-freeze paths unchanged.

### 2026-08-24 — Milestone 4: Persistent watchlist + alert core

- Retained the Milestone 1 transactional, restart-safe ordered watchlist.
- Added migration 3 for durable alert rules and trigger events with enabled/type,
  symbol, status, trigger-time, rule-time, and acknowledgement indexes.
- Added rule CRUD, event listing/filtering, and acknowledgement APIs.
- Added deterministic, idempotent trigger evaluation for market stress/new event,
  EMA200 crossings, recovery thresholds, watchlist entry/exit, funding extremes,
  OI regime changes, and cross-exchange edge thresholds.
- Snapshot publication evaluates currently available stress/EMA/recovery inputs;
  watchlist writes evaluate entry/exit rules transactionally. Future feed values
  remain `null` and cannot create false triggers.
- Deleting rules preserves historical alert events via nullable rule identity.
- No notification provider, webhook credential, or order execution was added.
- Deterministic alert/API/storage tests and full `npm run verify`: PASS.

### 2026-08-24 — Milestone 5: Binance market-structure data

- Verified current official Binance contracts: OI history is 15m period-end data
  with latest-one-month availability; funding history is ascending by funding time;
  current funding/mark/index includes next funding time; adjusted interval metadata
  is separate; all-market liquidations publish only the latest per symbol per 1000ms
  and now merge UM/CM with `st` source identity.
- Added bounded centralized collection for liquidity-ranked OI/funding coverage,
  persisted timestamp-safe observations, and cached structure APIs.
- Added official live liquidation capture with reconnect backoff, UM-only filtering,
  explicit `liquidationCoverageFrom`, 1m/15m aggregation, and no historical backfill.
- Added universe-wide closed-kline taker buy/sell ratio and imbalance without raw
  aggTrade downloads.
- Added point-in-time OI/funding alignment helpers and explicit exchange timestamp,
  interval start/end, `knownAt`, and `ingestedAt` semantics.
- `npm run verify`: PASS.
- `npm run smoke:market-structure`: PASS — BTC OI/funding schemas and timestamps
  valid, current funding interval observed as 8h, official liquidation stream
  connected; no liquidation event was required or fabricated.

### 2026-08-24 — Milestone 6: Market-structure state engine

- Added configurable, deterministic `RISK_REBUILD`, `SHORT_COVERING`,
  `LEVERAGED_CHASE`, `FAILED_RECOVERY`, `NEUTRAL`, and `INCOMPLETE` explanatory
  states without a composite Alpha score.
- Aligned price and OI over a conservative default 4h closed-data window and
  enforced `knownAt <= evaluatedAt` for OI, current/historical funding, and
  liquidation inputs.
- Exposed price/OI changes, funding state/change, liquidation metrics, taker
  imbalance, reason codes, thresholds, missing/stale fields, and coverage.
- Defined confidence exclusively as data completeness. Critical missing/stale
  inputs return `INCOMPLETE`; confidence is never direction probability, expected
  return, trade confidence, or Alpha strength.
- Preserved real zero versus `null`: full captured liquidation windows can report
  zero events, while partial/absent history leaves full-window metrics `null` and
  separately exposes observed partial-window metrics.
- Cached and persisted state observations centrally. Added cached market summary
  and symbol state APIs; GET requests do not fetch Binance or recompute the
  universe.
- Wired real aligned funding/OI values into the existing deterministic alert
  cadence while keeping unavailable values `null`.
- Added deterministic fixtures for all states, missing OI, configurable rules,
  zero versus null, stale inputs, partial liquidation coverage, funding timing,
  OI alignment, completeness semantics, and API payloads.
- `npm run verify`: PASS. Frozen V1 paths unchanged; Primary OOS and sensitivity
  were not run.

### 2026-08-24 — Milestone 7: Market-structure Research V2

- Added a separate `server/research/v2/` namespace with point-in-time features for
  OI delta, funding delta/state, liquidation imbalance, taker imbalance,
  Price × OI, Price × Funding, and the M6 state classification.
- Enforced `knownAt <= evaluationAt` for every selected source and retained
  explicit missing/stale values. Future fixture rows are ignored deterministically.
- Reused historical listing/warm-up/liquidity eligibility and PRE_ONSET universe
  timing; evaluation remains anchored to `eventDetectedAt`.
- Enforced Development/OOS separation and event-level coverage aggregation. Every
  row records `outcomeEvaluationPerformed = false`; no future return, Alpha mining,
  threshold tuning, or composite score was added.
- Added migration 4 and durable liquidation WebSocket coverage intervals. Unknown
  restart gaps cannot be represented as zero-event coverage; pre-migration raw
  liquidations do not prove continuous coverage.
- Added an offline local-SQLite coverage CLI with durable-event and existing
  point-in-time event/universe input modes. Outputs are local-only under
  `research/output/v2/`.
- Initial Development coverage audit: 3 events / 300 observations; usable OI
  0 events / 0 observations; Funding 1 / 73; Liquidations 0 / 0; Taker 1 / 100;
  classifiable M6 0 / 0; fully complete M6 0 / 0. Missing OI/liquidation history
  was not fabricated or projected backward.
- Funding coverage at the evaluated event horizons is
  `1784649600002..1787389200002`; taker coverage is
  `1787053499999..1787390099999`; proven event-time OI and liquidation coverage
  are absent.
- Deterministic Research V2, storage, M6 regression, type, and lint tests: PASS.
  Frozen V1 was unchanged; Primary OOS and sensitivity were not run.

### 2026-08-24 — Milestone 8: Normalized multi-exchange domain

- Added one shared public-data adapter contract for instruments, ticker,
  top-of-book, funding, OI, mark, index, depth, and health.
- Added explicit per-capability `SUPPORTED`/`UNSUPPORTED` results. Spot funding/OI
  and unavailable market types are never synthesized.
- Normalized venue symbol, canonical base/quote/settle, spot/perpetual/future,
  linear/inverse, multiplier and multiplier unit, tick/step, funding interval,
  expiry, mark/index, bid/ask, OI units, volume units, and depth quantity units.
- Implemented fixture-backed Binance, OKX, Bybit, and Hyperliquid REST adapters on
  one injectable bounded HTTP transport.
- Binance covers public spot, USD-M/COIN-M perpetuals, and delivery futures; OKX
  and Bybit cover spot/perpetual/futures; Hyperliquid covers spot/perpetual and
  explicitly has no dated-future capability.
- The domain can represent Perp ↔ Perp across all target venues and Binance
  Spot ↔ Perp / Delivery Future ↔ Perp without calling last-price gaps arbitrage.
- `npm run test:venues`: PASS.
- `npm run smoke:venues`: PASS — 4,583 Binance, 2,006 OKX, 1,414 Bybit, and 558
  Hyperliquid instruments observed; BTC perpetual bid/ask, funding, OI, mark/index,
  20-level depth, and health passed for every venue.
- No authenticated API, credential, execution, order, or position method exists.

### 2026-08-24 — Milestone 9: Real-time multi-exchange feeds

- Added independent resilient public WebSocket streams for Binance USD-M book
  ticker, OKX public tickers, Bybit linear tickers, and Hyperliquid BBO.
- Added bounded exponential reconnect, heartbeat where required, subscription
  restoration, per-venue last-message/last-success timestamps, stale transitions,
  partial-delta merging, and timer-safe graceful shutdown.
- Added a failure-isolated manager that refreshes slower REST capabilities on a
  configurable cadence, publishes only cached snapshots to API reads, and persists
  health only on signature changes.
- A failed venue remains `DEGRADED`/`STALE`/`DISCONNECTED` without stopping peers or
  the existing Binance backend.
- `npm run test:venue-feeds`: PASS for four protocol fixtures, reconnect,
  resubscribe, partial deltas, stale state, shutdown, and venue isolation.
- `npm run smoke:venue-feeds`: PASS — all four public streams connected and emitted
  current BTC bid/ask. Live verification caught and corrected OKX alphanumeric
  subscription-ID validation and Bybit one-sided ticker deltas.
- No authenticated stream, private account data, or execution method exists.

### 2026-08-24 — Milestone 10: Relative-value engine

- Added same-asset perpetual pair calculations over cached venue feeds with median
  fair-value references grouped by base, quote, and settle asset.
- Added both executable directions from buy ask/sell bid, raw mid spread explicitly
  marked theoretical, venue basis to fair value, quote age, timestamp skew, venue
  health, crossed-book validation, and null-preserving quality flags.
- Added current funding differential, actual interval fields, annualized display
  equivalents only when intervals are known, next-funding alignment, and mismatch
  flags. Unknown intervals remain `null` rather than assuming eight hours.
- Cross-USDT/USDC comparisons never share a fair value and cannot set
  `executableInputs=true` without an FX/conversion source.
- `GET /api/relative-value` derives only from the in-memory multi-venue snapshot and
  makes no external request.
- `npm run test:relative-value`: PASS for directional bid/ask math, fair value,
  funding intervals, stale/skew handling, stablecoin mismatch, null semantics, and
  API response.
- `npm run smoke:relative-value`: PASS — four BTC perpetual feeds, six venue pairs,
  three same-unit pairs with fresh executable inputs; no profitable edge assertion.

### 2026-08-24 — Milestone 11: Arbitrage opportunity scanner

- Replaced the blanket `/api/arbitrage/:kind` 501 with cached `CROSS_EXCHANGE`,
  `FUNDING`, and `BASIS` scanner responses plus operational status.
- Cross-exchange rows expose direction, entry bid/ask, raw basis, gross edge,
  explicit/unknown fees, bounded slippage, available depth, net edge, funding
  timing, quote age, freshness, risk flags, and quality.
- Added a one-second background scanner over in-memory feed snapshots and
  signature-deduplicated opportunity persistence. API GETs make no venue requests.
- Fee defaults are deliberately unknown. `ACTIONABLE` requires explicit fees for
  both legs, fresh aligned live books, matching quote/settle units, fresh sufficient
  depth, and positive net edge; otherwise the row is `THEORETICAL`.
- Funding and median-reference basis rows remain theoretical because exit cost or
  an executable reference leg is not modeled.
- `npm run test:opportunities`: PASS for fee/net calculations, classifications,
  risk flags, persistence deduplication, and API kinds/error shape.
- `npm run smoke:opportunities`: PASS — six live BTC pairs observed; all remained
  theoretical with unknown default fees and no profitable-opportunity assertion.

### 2026-08-24 — Milestone 12: Depth and slippage model

- Added deterministic per-leg order-book walking for configurable `$1k`, `$5k`,
  `$10k`, `$25k`, `$50k`, and `$100k` default notionals.
- Added base, quote, and contract quantity conversion using explicit contract
  multiplier units; unknown multipliers produce zero modeled capacity, not a guess.
- Added buy/sell VWAP, top price, non-negative slippage, executed base/notional,
  levels consumed, total capacity, and sufficient-liquidity flags.
- Partial books return their actual executed capacity and never extrapolate missing
  levels. Stale or insufficient depth blocks `ACTIONABLE` classification.
- Deterministic depth tests cover partial levels, insufficient books, base-valued
  and quote-valued contract multipliers, and unknown multiplier semantics.

### 2026-08-24 — Milestone 13: API completion

- Added typed API envelope/error/pagination contracts and additive combined system
  health with venue and opportunity status while preserving `/api/health` fields.
- Added cached venue capability, per-venue health, all/venue instrument pagination,
  filtering and validation, plus per-asset relative-value and full scanner routes.
- Added explicit OI, funding, liquidation, and taker-flow market-structure
  subresources with computed time, coverage, quality, and zero/null semantics.
- Opportunity endpoints now return scanner coverage and classification meaning;
  invalid venue/kind/market type/pagination inputs return stable error codes.
- Wired actionable cross-exchange net-edge threshold crossings into durable alerts;
  default `actionableOnly=true` prevents theoretical alerts and previous-state
  comparison prevents one alert per scanner refresh.
- Added `docs/API.md` and updated architecture/backend/alert documentation.
- `npm run test:api`: PASS for health, venue, instruments, structure subresources,
  relative value, and opportunity contracts; existing v0.1.1 routes remain.

### 2026-08-24 — Milestone 14: Data quality

- Added consolidated cached `/api/data-quality` and per-venue quality snapshots
  covering freshness, capabilities, request failures, last success, discovered and
  tracked coverage, timestamp alignment, and opportunity input quality.
- Added per-instrument `FRESH`, `STALE`, `MISSING`, and `FUTURE_TIMESTAMP` states for
  top book, ticker, funding, OI, mark, index, and depth.
- Enforced `null = unavailable` and `0 = measured zero`; deterministic tests retain
  zero funding and zero OI as available while missing mark/depth remains null.
- Future exchange timestamps beyond tolerance now block relative-value executable
  inputs and propagate an explicit scanner risk flag instead of being clamped fresh.
- Documented actual Binance liquidation live coverage and explicitly states that
  multi-venue quote/REST history is not retained or fabricated.
- `npm run test:data-quality`: PASS for staleness, future clocks, venue failures,
  coverage, historical ranges, zero/null semantics, and empty-state behavior.

### 2026-08-24 — Milestone 15: Rate-limit and network hardening

- Replaced the basic shared venue transport with per-origin concurrency queues,
  configurable request pacing, timeout, finite retry budgets, capped exponential
  backoff, and bounded jitter.
- Added 429/418 `Retry-After` handling and fast permanent-4xx failure so invalid
  requests do not consume the transient retry budget.
- Added independent CLOSED/OPEN/HALF_OPEN circuits with configurable failure and
  cooldown thresholds. Open circuits fail locally and do not call fetch.
- Added origin operational state for in-flight/queued requests, last request/success/
  failure, consecutive failures, circuit-open time, and sanitized last error.
- Added global and Binance/OKX/Bybit/Hyperliquid environment controls without
  embedding credentials or claiming venue quota guarantees.
- `npm run test:network`: PASS with injected fetch/time/sleep/random for concurrency,
  pacing, Retry-After, backoff, permanent errors, circuit opening, and recovery.

### 2026-08-24 — Milestone 16: Performance and retention

- Profiled the active database before optimization: 51,306,496 bytes, 262,500
  closed candles, 20,972 market-structure rows, and no free SQLite pages. One
  hundred representative latest-history queries completed in 0.2–305 ms total.
- Added a read-only `npm run profile:backend` command that tolerates pre-migration
  databases and never calls exchanges, writes data, or runs research.
- Added independent live-data retention windows for candles, non-liquidation
  market structure, raw liquidations, venue health, and stress diagnostics.
- Deletion is transactionally bounded per table family, followed by SQLite planner
  optimization and passive WAL checkpointing; failures do not stop the backend.
- Default 30-day candle retention bounds the dominant measured growth source
  (about 50,592 rows/day at 527 instruments and 96 bars/day). Research caches and
  Frozen V1 are explicitly outside live retention.
- Added `docs/PERFORMANCE.md`, environment controls, and deterministic bounded-
  batch/current-row/service-status verification.
- `npm run test:retention`, typecheck, and lint: PASS. Rust was not introduced.

### 2026-08-24 — Milestone 17: Observability

- Added lightweight `GET /api/system/operations` telemetry with process uptime and
  memory, snapshot cycles/duration/coverage, event and alert counts, venue REST and
  stream state, discovery/tracking coverage, request queues/retries/failures/circuit
  state, storage writes, opportunity calculations, and retention runs.
- Added cumulative per-origin logical request, wire-attempt, success, failure,
  retry, and circuit-rejection counters while preserving existing network status.
- Added one-line structured JSON startup, shutdown, snapshot, collection, and
  failure records. Credential-shaped keys, query values, and bearer values are
  redacted and strings are bounded.
- Venue-health persistence failures are isolated and retried on the next matching
  state rather than escaping stream or collection callbacks.
- Graceful SIGINT/SIGTERM shutdown is idempotent and stops collection, scans,
  streams, maintenance, HTTP listening, and SQLite in order.
- Added `docs/OBSERVABILITY.md` and deterministic redaction, telemetry API,
  counter, circuit, and shutdown-state tests.
- `npm run test:observability`, network, venue-feed, opportunity, API, typecheck,
  and lint: PASS.

### 2026-08-24 — Milestone 18: VPS deployment readiness

- Added `npm start` for the production API while preserving `npm ci` plus
  `npm run dev` local development. The `tsx` runtime is now a production lockfile
  dependency rather than relying on dev-only installation.
- Added a provider-neutral Node 26 multi-stage Dockerfile with production-only
  dependencies, non-root execution, `/app/data` SQLite volume, port 8787, and a
  readiness-aware healthcheck. The build context allowlists only required source.
- Added `docs/DEPLOYMENT.md` for direct supervised startup, reverse proxy/firewall,
  backups, Docker volume/image replacement, health/operations checks, environment,
  graceful shutdown, and capacity references. No Kubernetes or cloud-specific
  service was introduced.
- Fixed a shutdown race found by the live process smoke: startup/collection work is
  now drained before SQLite closes, stopped snapshot startup cannot schedule new
  timers, and market-structure background requests are tracked to settlement.
- `npm run smoke:production`: PASS — temporary production SQLite initialized, API
  listened and answered health, SIGTERM drained work, and exit code was zero.
- `npm run test:deployment`: PASS for runner, runtime dependency, non-root user,
  persistent volume, narrow context, healthcheck, and operator documentation.
- Docker/Podman is not installed on this Mac, so an actual image build was not
  claimed; the documented build command remains for the Docker-capable VPS.

### 2026-08-24 — Milestone 19: Security and configuration

- Confirmed all current exchange integrations use public market-data interfaces;
  adapters expose no account, position, wallet, signature, private-stream, order,
  cancellation, or execution capability. Hyperliquid POSTs query public `/info`.
- Confirmed the only frontend variables are data source, API base URL, and local
  Vite proxy target. No exchange credential is required or accepted by the UI.
- Added `npm run test:security`, which scans tracked and non-ignored files without
  printing candidate values and rejects common credential/private-key signatures,
  non-empty sensitive example values, sensitive files, Vite secret variables,
  authenticated venue methods, execution surfaces, and broad Docker copies.
- Current audit: 191 repository files checked, zero findings. Separate full Git
  history scan across 23 commits found zero credential-signature file hits; history
  also contains no blob above 10 MiB.
- `npm audit --omit=dev`: PASS, 0 vulnerabilities. Runtime `.env` values on a VPS
  remain an operator responsibility and cannot be inspected by repository audit.
- Added `docs/SECURITY.md` covering localhost defaults, reverse-proxy authentication,
  firewall/TLS, log redaction, frontend-public configuration, and no-execution scope.

### 2026-08-24 — Milestone 20: Testing and final audit

- Added a completion contract that requires every deterministic backend suite in
  `npm run verify`, keeps every public live smoke separate, excludes OOS/sensitivity,
  checks the completed API/document set, and verifies the Frozen V1 spec hash.
- Corrected stale README limitations and completed architecture, model, backend,
  changelog, deployment, performance, observability, security, API, data-quality,
  market-structure, multi-venue, relative-value, and arbitrage documentation.
- Final `npm ci`: PASS — 330 packages installed, 331 audited, 0 vulnerabilities.
- Final `npm run verify`: PASS from the clean install, including frontend state,
  repository/model, always-on market, structure/state, migrations/restart, events,
  alerts, Research V1 regression/V2 coverage, four adapters/feeds, relative value,
  opportunities/depth/fees, API, quality, networking, retention, observability,
  deployment, security, completion contract, typecheck, lint, and production build.
- Final public smokes: Binance PASS (527 active USDT perpetuals); market structure
  PASS (BTC OI/funding plus live liquidation connection, no event fabricated);
  venue REST PASS (4,583 Binance / 2,006 OKX / 1,414 Bybit / 558 Hyperliquid);
  venue streams PASS (all four connected with BTC bid/ask); relative value PASS
  (6 pairs, 3 same-unit executable-input pairs); opportunities PASS (6 cross rows,
  all correctly theoretical because default fees are unknown); production PASS
  (health and clean SIGTERM).
- Remaining explicit limitations: historical liquidation before captured coverage,
  historical multi-venue books, stablecoin FX conversion, authenticated fee tiers,
  private account state, execution, and Hyperliquid dated futures are unavailable.
  Docker image build was not run because no Docker/Podman daemon is installed.
- Frozen V1 spec SHA-256 remains
  `aa2b8cb51a06b963a0c609c169ec913d0a8f65a6b3ec02f736ac433a8274ccb6`;
  protected paths have no diff. Primary OOS and sensitivity were not rerun.

## In Progress

- None. Backend scope is complete; no merge, tag, release, or execution work was
  performed.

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
- Use a 4h default M6 explanation window with conservative thresholds documented in
  `docs/MARKET_STRUCTURE.md`; do not tune them against future returns.
- Treat liquidation capture coverage independently from observed zero events.
- Research V2 coverage precedes explanatory analysis. Development and OOS samples
  cannot be mixed; a future predictive hypothesis requires a separate freeze.
- Preserve source quantity/OI units and explicit contract multipliers; never assume
  all funding intervals are 8h or all contracts have multiplier 1.

## Test Status

| Check | Status | Last run |
|---|---|---|
| `npm ci` | PASS | 2026-08-24 |
| `npm run verify` | PASS (final clean install) | 2026-08-24 |
| Storage migrations | PASS | 2026-08-24 |
| Restart persistence | PASS | 2026-08-24 |
| `npm run smoke:binance` | PASS | 2026-08-24 |
| Always-on market calculations/API | PASS | 2026-08-24 |
| Live no-event market backend | PASS | 2026-08-24 |
| Event history restart/API | PASS | 2026-08-24 |
| Watchlist/alert persistence and API | PASS | 2026-08-24 |
| Binance market-structure deterministic/live | PASS | 2026-08-24 |
| Market-structure state engine/API | PASS | 2026-08-24 |
| Full `npm run verify` (Milestone 6) | PASS | 2026-08-24 |
| Research V2 point-in-time/coverage | PASS | 2026-08-24 |
| Initial Research V2 Development coverage report | PASS (coverage-only) | 2026-08-24 |
| Multi-venue normalized fixture adapters | PASS | 2026-08-24 |
| `npm run smoke:venues` | PASS | 2026-08-24 |
| Multi-venue feed resilience fixtures | PASS | 2026-08-24 |
| `npm run smoke:venue-feeds` | PASS | 2026-08-24 |
| Relative-value calculations and API | PASS | 2026-08-24 |
| `npm run smoke:relative-value` | PASS | 2026-08-24 |
| Opportunity/depth deterministic tests and API | PASS | 2026-08-24 |
| `npm run smoke:opportunities` | PASS | 2026-08-24 |
| Completed API surface and validation | PASS | 2026-08-24 |
| Consolidated data-quality and null/zero tests | PASS | 2026-08-24 |
| Bounded network and circuit tests | PASS | 2026-08-24 |
| Read-only backend profile and bounded retention | PASS | 2026-08-24 |
| Structured observability, redaction, and shutdown state | PASS | 2026-08-24 |
| Production process startup and graceful SIGTERM smoke | PASS | 2026-08-24 |
| Docker/VPS deployment contract | PASS (static; Docker unavailable locally) | 2026-08-24 |
| Repository/current-history secret and execution audit | PASS (0 findings) | 2026-08-24 |
| Production dependency audit | PASS (0 vulnerabilities) | 2026-08-24 |
| Completion contract and documentation matrix | PASS | 2026-08-24 |
| Final public Binance/structure/venue/feed/RV/opportunity smokes | PASS | 2026-08-24 |
| Final production startup/SIGTERM smoke | PASS | 2026-08-24 |
| Frozen V1 spec/protected-path integrity | PASS | 2026-08-24 |

## Next Action

No automatic next action. Keep the branch unmerged and unreleased until explicitly
reviewed; build the Docker image on the target Docker-capable VPS before deployment.

## v0.4.0 Release Readiness — 2026-08-25

- Backend M1–M20: COMPLETE.
- Frontend F1–F14: COMPLETE.
- Final design QA: COMPLETE.
- Final Market Structure detail-mode QA: PASS.
- Release blockers: 0.
- High-severity findings: 0.
- Target release: `v0.4.0`.
