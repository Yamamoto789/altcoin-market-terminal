# Architecture

Altcoin Market Terminal has two deliberately separate execution paths. The live terminal builds one atomic market snapshot for interactive monitoring; the research pipeline replays historical information under point-in-time constraints. Research commands never participate in an HTTP request or scheduled live refresh.

## Live terminal

```text
Public Binance USD-M Futures REST data
                  ↓
         Binance adapter/client
                  ↓
       MarketDataCache + SQLite storage
       (15m candles, instruments,
        tickers, universe, failures)
                  ↓
       Domain analysis and anchors
                  ↓
       SnapshotService atomic state
                  ↓
             Fastify API
                  ↓
       LiveRotationRepository seam
                  ↓
            React terminal
```

### Snapshot computation

`server/services/snapshotEngine.ts` owns one serial, persistent worker. Each
accepted snapshot establishes an independent packed candle baseline. Initial
series of 64 KiB or more use a shared buffer, written once by the parent and
only read by the worker. Small initial series and later changes use transferred
buffers so worker ownership cannot detach the baseline. On the
next request the parent compares every field, sends the number of expired and
retained bars plus the changed suffix, then replaces the baseline only after
the worker replies. A worker failure invalidates it. An idle worker does not
keep a CLI process running. Shutdown releases its state.

`server/compute/incremental.ts` retains numeric results for the last batch.
A rolling high can survive a shifted history if the full window is present.
EMA continuation requires the original seed, so trimming the left edge
recomputes that series. Each stress result is reused only for the same
timestamp and identical ordered drawdown values. Coverage, detector state,
ranking, event continuity, ticker-dependent values and chart serialization are
evaluated for each snapshot. Eviction follows the current symbol and bar sets.

`server/compute/marketMath.ts` defines the portable calculation interface.
Native Node-API and Wasm adapters share Rust kernels in `rust/market-core`.
The native bridge copies typed arrays into per-thread Rust storage, and Wasm
uses linear memory. Both bound a single batch to 4,194,304 doubles. Missing
windows and insufficient peers use internal NaN sentinels. The API preserves
its existing null and omission conventions. The browser runs the portable
version, with a TypeScript fallback.

The regular events and validation commands can use parallel Rust historical
features. Frozen replay retains its original TypeScript selection and scoring
path. See [engine selection](DEPLOYMENT.md#rust-snapshot-engine).

### Frontend

`src/` contains the React terminal. Pages obtain data only through the `RotationRepository` boundary in `src/data/repository.tsx`; components do not import the Binance client or backend implementation. `LiveRotationRepository` implements HTTP-backed reads, while the deterministic mock repository supports interface and repository verification.

### Repository boundary

The contracts in `handoff/types.ts` define the data shapes consumed by Overview, Rotation, Symbol Detail, and Market Map. This seam keeps view logic independent from whether the source is mock data or the live Fastify API.

### Fastify API

`server/api/` exposes typed snapshot envelopes, event views, symbol detail, maps,
health, normalized venues/instruments, market-structure resources, relative value,
and opportunity scans. API handlers read completed snapshots; they do not contact
exchanges or recompute the full universe per request. See [API.md](API.md).

### Snapshot service

`server/services/snapshotService.ts` coordinates the model cadence. It sends aligned closed candles to `snapshotWorker.ts` for breadth, event detection, recovery and cross-sectional calculations. The API keeps serving the last completed snapshot while the worker runs. A failed discovery or inadequate coverage triggers a retry within one minute. The original timestamp stays visible, and health reports the failure.

A pressure episode may have a pending ID while the model waits for a confirmed low or fetches missing pre-onset history. Once confirmed, the event and its related views persist in a single transaction. The cache retains the pre-onset baseline beyond its normal rolling window and restores pending and active events from SQLite on restart. The default live event window, including the baseline, is bounded at 2,880 bars (30 days). Increase `MAX_EVENT_HISTORY_BARS` for longer windows. When the baseline is outside that window, health reports `eventHistoryLimited`, and the model withholds recovery metrics rather than fabricating a new anchor.

### Durable storage

`server/storage/` provides checksum-validated SQLite migrations and repositories for instruments, candles, snapshots, diagnostics, events, watchlists, market structure, venue health, and opportunities. WAL-backed persistence supports restart continuity and history, while current API reads continue to use the atomic in-memory snapshot. See [STORAGE.md](STORAGE.md).

### Binance adapter

`server/binance/` discovers currently trading USDT perpetual contracts and loads public ticker/kline data. `MarketDataCache` owns bounded requests and the in-memory series used by the live analysis.

### Domain analysis

`server/domain/` contains the event detector, FOMO/wick/structural anchors, recovery geometry, EMA structure, relative metrics, robust statistics, and aggregate builders. Domain calculations operate on closed 15-minute candles.

`server/domain/marketState.ts` builds a separate always-on snapshot before event-relative analysis. It reports current cross-sectional returns, drawdowns, threshold breadth, EMA structure, volume, taker flow, and detector diagnostics whether or not an event exists. Event-relative Recovery remains absent when the detector returns no event.

### Always-on market API

The following cached GET routes never trigger an exchange request:

- `GET /api/market/status`
- `GET /api/market/breadth`
- `GET /api/market/symbols`
- `GET /api/market/symbols/:symbol`
- `GET /api/market/stress`

Every response carries `computedAt`, `stale`, and universe coverage. Missing EMA,
ticker, or interval history is serialized as `null` with per-symbol quality metadata,
not as zero.

### Event history

Every completed event-relative snapshot upserts the event lifecycle record and saves
the latest overview, rotation, market-map, and per-symbol detail payload. The archive
survives restart and is available through `GET /api/events`, `GET /api/events/:id`,
and the existing event-relative route family. Both GET and backward-compatible POST
rotation reads are supported. Current-event reads still prefer the atomic in-memory
snapshot; historical reads use the durable repository.

`eventOnsetAt` remains retrospective geometry. The persisted `eventDetectedAt` is
the first closed-bar `knownAt` and is never replaced by onset when an event is read
from history.

### Watchlist and alerts

Watchlist replacement and ordered items are one SQLite transaction. Alert rules and
events are durable audit records. A pure deterministic evaluator handles market
stress/event transitions, EMA200 crossings, recovery thresholds, watchlist changes,
and later funding/OI/opportunity thresholds. Re-evaluating the same closed bar is
idempotent. See [ALERTS.md](ALERTS.md).

### Binance market structure

`BinanceMarketStructureService` centrally collects a bounded liquidity-ranked subset
of official OI and funding REST data, captures the official all-market liquidation
stream from startup onward, and persists closed-candle taker flow. It owns refresh
timers, WebSocket reconnect, coverage, and cached API state. See
[MARKET_STRUCTURE.md](MARKET_STRUCTURE.md).

The deterministic market-structure state builder aligns price, OI, funding,
liquidations, and taker flow at an explicit evaluation timestamp. The service
caches and persists completed state observations. `GET /api/market-structure` and
`GET /api/market-structure/:symbol` read this cache and never trigger exchange
requests or universe-wide recomputation.

### Normalized venue adapters

`server/venues/` defines one public-data adapter contract and normalized instrument,
ticker, top-of-book, funding, OI, mark/index, depth, and health types. Binance, OKX,
Bybit, and Hyperliquid use the same injectable HTTP transport while retaining their
source-specific symbol, contract, multiplier, funding-interval, and unit semantics.
See [VENUES.md](VENUES.md).

### Event structure history

The snapshot transaction stores aligned market-structure rows alongside event
rotation and symbol details. Readers compare bar timestamps before joining
these resources. Observations reflect publication time and must not be used
as information available at the earlier event onset.

### Multi-venue feeds and opportunities

`MultiVenueFeedManager` owns isolated REST/stream runtimes and publishes one cached
venue snapshot. Node owns the sockets and HTTP requests. Each stream uses a
bounded queue. On hitting the frame or byte limit the socket callback drains
queued work before accepting the next frame. The Wasm engine decodes supported
top-of-book messages and REST depth snapshots. Unusual frames can be returned
to the TypeScript parser. A protocol failure resets the stream before reconnect.

`relativeValue.ts` groups comparable instruments. `venueMath.ts` supplies
same-unit fair values, two-way spreads, depth fills, funding and basis prices.
The reference path uses `depthModel.ts` and `roundTrip.ts`. The Rust path batches
prices and book levels in Wasm. TypeScript retains risk flags and classification.
Each supported instrument uses an incremental [L2 book](STREAMING.md#incremental-l2-depth)
with its own sequence state. The scanner receives depth and the best prices from
one published revision. During synchronization, only indicative quotes remain.
See [Venue Core](VENUE_CORE.md) for supported decoders, queue limits,
fallback behavior and parity tests.
`OpportunityService` recomputes scanner rows from memory, persists changed states,
and feeds threshold-crossing alerts. Unknown fees or missing/stale inputs remain
theoretical. No module contains order placement or private account operations. See
[STREAMING.md](STREAMING.md), [RELATIVE_VALUE.md](RELATIVE_VALUE.md), and
[ARBITRAGE.md](ARBITRAGE.md).

`dataQuality.ts` consolidates per-field freshness, missing/zero semantics, source
capabilities, request failures, time alignment, and historical coverage without
mutating the underlying snapshots. See [DATA_QUALITY.md](DATA_QUALITY.md).

All adapters share a per-origin bounded HTTP transport with pacing, retry budget,
Retry-After, jitter, and circuit state. See [NETWORK.md](NETWORK.md).

## Research pipeline

```text
Public Binance historical data
                ↓
   Local cache (ignored by Git)
                ↓
HistoricalFeatureMatrix
  timestamp × symbol-local features
                ↓
Point-in-time liquidity ranking
                ↓
Cross-sectional stress diagnostics
                ↓
Event replay and event-time universe
                ↓
Factor validation and event-equal aggregation
                ↓
Frozen specification and OOS artifacts
```

### Research subsystem

`server/research/` and `scripts/research*.ts` are offline-only. They reconstruct historical contract availability, enforce closed-bar information boundaries, select event-time universes, validate factors at frozen evaluation/forward horizons, and emit reproducible reports.

`server/research/v2/` is a separate market-structure namespace. Its coverage
pipeline reuses point-in-time historical universes, selects only market-structure
observations known by evaluation time, enforces Development/OOS separation, and
does not build outcome fields. See [RESEARCH_V2.md](RESEARCH_V2.md).

### Historical feature matrix

`HistoricalFeatureMatrix` precomputes reusable symbol-local rolling drawdown and historical liquidity values once. At each timestamp, the expensive eligible cross-section is sorted once and exact prefix slices produce Top50, Top100, Top200, and all-eligible diagnostics. The old implementation remains a deterministic regression oracle. Universe-dependent stress statistics and factor validation are still recomputed from the correct selected slice.

### Frozen research process

`research/specs/frozen-v1.json` fixes the detector, point-in-time universe, recovery geometry, factors, hypotheses, horizons, and classification rules. `run-start.json` records the spec and original source-tree hashes before OOS evaluation. The compact protected artifacts under `research/output/oos/frozen-v1/` are audit records and must not be reformatted or regenerated during repository maintenance.

## Boundary guarantees

- Live requests never launch research jobs.
- `npm run verify` does not download market history or run OOS/sensitivity suites.
- Historical caches and raw feature/observation tables are local and ignored.
- Frozen V1 outputs remain independent of later performance refactors.
- No execution, order placement, private-account, or exchange-credential path exists
  in the current backend.
- Live retention operates only on configured SQLite time-series families; it never
  traverses research cache/output or Frozen V1 artifacts.
- Operations, deployment, and security boundaries are documented in
  [OBSERVABILITY.md](OBSERVABILITY.md), [DEPLOYMENT.md](DEPLOYMENT.md), and
  [SECURITY.md](SECURITY.md).
