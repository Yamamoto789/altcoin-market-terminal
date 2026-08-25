# Recovery backend notes

The analytical snapshot uses only closed 15-minute Binance USD-M Futures candles.
HTTP requests read completed in-memory snapshots and never contact an exchange.

Durable state uses built-in `node:sqlite` with startup migrations and WAL. The default database path is `.data/deleveraging-monitor.sqlite`; override it with `DATABASE_PATH`. Collection persists instruments and closed candles, snapshot publication persists events and current snapshot families, and the watchlist is transactional and restart-safe. A storage failure is reported separately in `/api/health` and does not discard the last in-memory snapshot. See `docs/STORAGE.md`.

The always-on market snapshot is built from the same closed-candle cache before event-relative recovery analysis. `/api/market/status`, `/api/market/breadth`, `/api/market/symbols`, `/api/market/symbols/:symbol`, and `/api/market/stress` remain populated under `Event = NONE`. They expose descriptive cross-sectional market state and detector conditions, not predictive Alpha.

Event lifecycle records and the latest overview, rotation, map, and symbol-detail snapshots are durable. `/api/events` remains available with no current event and after restart. Historical route reads use SQLite, while a matching current event continues to use the atomic in-memory snapshot. Persisted onset and detection timestamps retain their original distinct semantics.

Watchlists and alert rules/events are durable. Snapshot publication evaluates
stress, new-event, EMA200-crossing, recovery-threshold, funding, and OI rules;
watchlist writes evaluate entry/exit rules transactionally. Opportunity rules
evaluate actionable net-edge threshold crossings from the cached scanner and do
not repeat on every refresh. No notification provider
or execution credential is required. See `docs/ALERTS.md`.

Market-structure states are deterministic descriptive labels calculated from a
point-in-time aligned 4h price/OI/funding/liquidation/taker window. Critical
missing or stale data returns `INCOMPLETE`; partial liquidation capture lowers
completeness and is never treated as full-window zero. State `confidence` means
data completeness only. State GET routes read the completed service cache.

Sector metadata is a maintained static map in `config/sectors.ts`; unknown bases are `Other`. Sector relative strength requires at least two aligned computed peers. When fewer exist, `vsSectorPct` is neutral (`0`) and the chart's sector curve is flat at `100`, rather than inventing precision.

`volumeZ` is provisional. It robustly compares the recovery-window mean quote volume with equal-length rolling windows in the cached pre-event history. It returns neutral `0` when fewer than two equal-length baseline windows are available.

The default detector can legitimately report no active event. It emits robust cross-sectional diagnostics on every eligible closed bar and opens an episode only when at least two explicitly configured median/breadth conditions are true with at least 80% universe coverage. Four consecutive inactive bars terminate an episode. `eventDetectedAt` is the first closed-bar `knownAt` when the signal could exist. `eventOnsetAt` is a transparent retrospective breadth-deterioration estimate and is never a trading timestamp. Thin bars may be diagnosed but cannot open an event or redefine a peak.

Median, P10 tail, and severe-breadth stress peaks are preserved independently. The legacy canonical `stressPeakAt` uses the severe-breadth peak; it is not a hidden weighted score. Every diagnostic preserves `barOpenAt`, `barCloseAt`, and `knownAt`.

`EVENT_START_AT` activates the same downstream engine for a known onset. `EVENT_STRESS_PEAK_AT` may also be supplied; when it is absent, the detector derives the peak from the subsequent episode. FOMO high is always searched before the event start, while wick and confirmed structural lows are searched after it.

EMA current state and historical EMA interactions are intentionally separate. A test requires an approach from below into the configured tolerance or a below-to-above cross. A reclaim requires `previous close <= previous EMA200` and `current close > current EMA200`. Rejection is recorded historically after a genuine reclaim followed by the configured consecutive closes below; current rejection is true only while the tail remains below. Current states use this first-match order:

```text
LEADER           close > FOMO high and close > EMA20 > EMA200
TREND_RECOVERED  close > EMA20 > EMA200
HOLDING_EMA200   EMA200 < close <= EMA20 and EMA20 > EMA200
RECLAIM          close > EMA200 and EMA20 <= EMA200
EMA200_REJECTED  current tail still satisfies confirmed rejection
TESTING_EMA200   close is within tolerance below EMA200
BOUNCE           close > EMA20 and close < EMA200
BROKEN           otherwise
```

Research commands are isolated from the live snapshot cache:

```bash
npm run diagnose:events -- --from 2026-07-01 --to 2026-08-01 --format csv
npm run validate:factors -- --event-start 2026-07-15T00:00:00Z --evaluation-hours 2,4,6,12,24 --forward-hours 6,12,24,48
npm run research:download -- --from=2026-02-24 --to=2026-08-23
npm run research:events -- --from=2026-02-24 --to=2026-08-23 --universe=100
npm run research:validate -- --from=2026-02-24 --to=2026-08-23 --universe=100
npm run research:v2:coverage -- --sample=DEVELOPMENT
```

Research V2 is coverage-first and point-in-time. It exposes OI/funding deltas,
liquidation/taker imbalance, Price × OI, Price × Funding, and M6 state fields only
when their source `knownAt` is no later than evaluation. It never mixes Development
and OOS events or creates future-outcome fields. Liquidation WebSocket sessions are
persisted as explicit coverage intervals so restarts cannot fabricate zero events.

`server/venues/` provides normalized public-data adapters for Binance, OKX, Bybit,
and Hyperliquid. Instrument identity retains market/contract type, multiplier,
tick/step, funding interval, and quantity/OI units. Capability calls return explicit
`SUPPORTED` or `UNSUPPORTED`; spot funding/OI is never synthesized.

Independent public WebSocket connections provide top-of-book data with reconnect,
heartbeat, subscription restore, staleness, and failure isolation. Slower funding,
OI, mark/index, and bounded depth use centralized REST refreshes. The relative-value
and opportunity services calculate from that cache. Unknown account fees keep rows
theoretical; the backend never fabricates fee tiers or order-book capacity. See
`docs/STREAMING.md`, `docs/RELATIVE_VALUE.md`, `docs/ARBITRAGE.md`, and
`docs/API.md`.

`/api/system/operations` exposes bounded process-local collection, request,
snapshot, opportunity, storage, and retention counters. Structured logs redact
credential-shaped values. Live SQLite retention uses independent windows and never
touches research cache/output. See `docs/OBSERVABILITY.md` and
`docs/PERFORMANCE.md`.

Production can run directly with `npm start` or through the non-root backend
Dockerfile with `/app/data` persisted. SIGINT/SIGTERM drain startup and collection
work before SQLite closes. See `docs/DEPLOYMENT.md` and `docs/SECURITY.md`.

Paginated 15-minute history is incrementally stored in `.cache/research/binance/15m`; reproducible reports are written to `research/output`. Validation slices on `candle.closeTime <= evaluationAt`, so future lows, milestones, EMA interactions, ranks, and recovery maxima cannot leak into an earlier snapshot.

Multi-event research ranks the point-in-time universe using the median of seven pre-onset daily quote-volume totals. Listing history, continuous EMA/FOMO warm-up, and liquidity must all exist before onset. Evaluation horizons begin at `eventDetectedAt`, events receive equal aggregate weight, and a 24-hour research cooldown prevents one selloff from being counted repeatedly. `HISTORICAL_BREADTH` is a research-only, fixed profile (`median=-8`, breadth10=25, breadth15=8, breadth20=4, minimumConditions=2`) that also requires median or breadth10 to qualify, preventing nested tail breadth conditions from opening a tail-only event. It does not change live detection. Use `--stress-profile=PHASE2_LIVE` for sensitivity checks.

Research outputs distinguish MAE from true drawdown: `forwardMAEPct` is the worst return from evaluation price, while `forwardMaxDrawdownPct` is the worst peak-to-trough decline along the forward closed-price path. EMA reports expose separately named hit rates versus the universe median, BTC, ETH, and sector.
