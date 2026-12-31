# Altcoin Market Terminal

English · [繁體中文](README_ZH.md) · [简体中文](README_ZH_CN.md)

[**Open live demo ↗**](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/overview) · [Order books & replay](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/books) · [Download v1.0.2](https://github.com/Yamamoto789/altcoin-market-terminal/releases/tag/v1.0.2) · [Install or upgrade](docs/OPERATIONS.md) · [Compatibility](docs/COMPATIBILITY.md)

Altcoin Market Terminal (AMT) tracks market breadth, sector rotation, derivatives positioning and relative value across exchanges. During drawdown episodes, it measures how quickly individual contracts recover and which sectors lead the rebound.

**[Market regime V2](docs/REGIME_V2.md)** in the source build compares closed 15m, 1h, 4h and 24h windows. It separates price patterns from recovery phases. The API can add contract-level evidence when synchronized data are available. Pages shows price and volume only for this panel.

Open **Order Books** from the bottom bar on mobile. Select BTC, ETH or SOL for L2 on Binance, OKX, Bybit or Hyperliquid. Bitfinex R0 supplies L3 orders for BTC and ETH. Other L3 sources show **Disconnected**. Leave this view visible to record, then choose **L2 Replay** or **L3 Replay**. The browser keeps a rolling 8 MiB per level on this device, or in the tab if storage is unavailable. There is no historical backfill.

[![Binance live ticker and closed-bar market breadth, drawdowns and flow](docs/screens/en-overview.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/overview)

**Live feed** — Your browser connects directly to public Binance USDT-M data without an account or API key. At startup it selects up to 48 eligible altcoin perpetuals by rolling 24-hour quote volume, plus BTC and ETH as benchmarks. Reloading resamples the market and resets the watchlist.

## Interactive tour

Click any screenshot to open the view. These are real captures, so prices and event status will change. The top strip shows separate quote and 15-minute close times. WS indicates streaming quotes, REST indicates polling. Quotes older than 30 seconds are hidden. Restricted access never triggers a switch to simulated prices.

| [Rotation](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/rotation) | [Market map](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/map) |
| --- | --- |
| [![Latest trades and closed-bar returns](docs/screens/en-rotation.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/rotation) | [![Altcoin 24-hour change heatmap](docs/screens/en-map.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/map) |
| Sort by volume or change and open a contract to inspect its chart. | Colour shows the 24-hour move. During an active drawdown event both views switch to recovery analysis. |

[**Inspect BTCUSDT on 15-minute candles**](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/symbol/BTCUSDT) — The latest trade in the header may differ from the last completed candle on the chart.

[![BTCUSDT closed candles, volume, EMA20 and EMA200](docs/screens/en-symbol.png)](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/symbol/BTCUSDT)

The web demo uses up to 499 closed candles and shows the latest event reconstructable in that window. Run the full terminal for broader coverage, persistent archives and multi-venue features.

**v1.0.2** retains the existing settings and SQLite schema 5. Docker users should mount the existing volume with the renamed `altcoin-market-terminal:v1.0.2` image. [Back up before upgrading](docs/OPERATIONS.md). [Changelog](CHANGELOG.md) · [CI and release](docs/DEPLOYMENT.md#ci-and-release)

The terminal is for research and monitoring only. It cannot place orders. Software releases and strategy validation are independent.

## What it does

- Detects market-wide stress from cross-sectional drawdown and crash breadth.
- Exposes an always-on closed-15m market status, breadth, symbol, EMA, volume,
  taker-flow, and stress layer even when no drawdown event is active.
- Measures FOMO high, wick low, confirmed structural low, recovery, milestones, and recovery speed.
- Tracks EMA20/EMA200 structure, including tests, reclaims, holds, and rejections.
- Compares relative recovery against BTC, ETH, and a maintained sector taxonomy.
- Presents the monitoring terminal across current market, event
  recovery, market structure, relative value, alerts, and operations workspaces.
- Supports historical event replay, point-in-time universe construction, event-equal factor validation, and frozen out-of-sample research.
- Persists instruments, closed candles, events, snapshots, diagnostics, watchlists,
  market-structure observations, venue health, alerts, and opportunity states in
  local SQLite.
- Serves durable event archives and the latest overview, rotation, map, and symbol
  snapshots after backend restart.
- Persists watchlists plus deterministic alert rules/events with acknowledgement.
- Collects official Binance OI, funding, live liquidation snapshots, and closed-kline
  taker flow with explicit point-in-time and coverage semantics.
- Classifies cached market structure as risk rebuild, short covering, leveraged
  chase, failed recovery, neutral, or incomplete using transparent deterministic
  rules; completeness confidence is not a trading forecast.
- Provides a separate Research V2 point-in-time feature and coverage pipeline for
  OI, funding, liquidations, taker flow, and M6 states without outcome mining.
- Normalizes public Binance, OKX, Bybit, and Hyperliquid instruments and market-data
  capabilities for spot, perpetual, and supported dated-future markets.
- Maintains isolated public WebSocket/REST venue feeds, same-unit relative value,
  bounded book walking, and fee/slippage/depth-aware opportunity scans.
- Distinguishes theoretical rows from actionable-quality inputs; unknown fees,
  stale/misaligned data, unit mismatch, or insufficient depth cannot be actionable.
  `ACTIONABLE` means the required inputs and modeled costs are available; it does
  not mean guaranteed profit or a trading recommendation.

## Screens / interface

- **Monitor** — Overview (`/overview`), Market Structure
  (`/market-structure`), Rotation (`/rotation`), and Market Map (`/map`).
- **Relative Value** — Basis (`/basis`), Funding (`/funding`), and the
  Cross-Exchange, Funding, and Basis scanner tabs under `/arbitrage/*`.
- **My Workspace** — joined Watchlist (`/watchlist`) and deterministic alert
  rules/events (`/alerts`).
- **System** — Venue Health (`/venues`), Operations (`/operations`), and the
  durable Event Archive (`/events`).
- **Context detail** — Unified Symbol Detail (`/symbol/:symbol`) gates current
  price/recovery, market structure, positioning, event context, and relative
  value independently; Opportunity Detail is available at
  `/arbitrage/:kind/:id`.

In the full terminal, the frontend reads completed backend snapshots.
A GET does not initiate an exchange request. Missing, stale, partial,
empty, error, and unsupported states remain distinct, and unavailable fields are
not converted to zero. English, Traditional Chinese and Simplified Chinese are available on every
route. See [docs/FRONTEND_COMPLETION_STATUS.md](docs/FRONTEND_COMPLETION_STATUS.md)
for the milestone and verification ledger.

The original interface references are retained as `*.dc.html`, `canvas.json`, and the documents under `handoff/`. The screenshots above come from the public live build.

## Architecture

```text
Binance Futures
      ↓
Market Data Cache + SQLite History
      ↓
Analysis Engine
      ↓
Atomic Snapshot
      ↓
Fastify API
      ↓
TerminalRepository
      ↓
React Terminal
```

```text
Binance Historical Data
      ↓
Research Cache
      ↓
Point-in-Time Universe
      ↓
Event Replay
      ↓
Factor Validation
      ↓
Frozen OOS
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the live/research boundary.
SQLite configuration, migrations, and continuity semantics are documented in [docs/STORAGE.md](docs/STORAGE.md).
Binance explanatory feeds are documented in [docs/MARKET_STRUCTURE.md](docs/MARKET_STRUCTURE.md).

## Core concepts

- **Event onset** is a retrospective estimate of when broad deterioration began.
- **Event detection** is the closed-bar timestamp when configured breadth/stress conditions first became knowable.
- **Stress peak** preserves independent median, tail, and severe-breadth peaks.
- **FOMO High** is the highest pre-event high in the configured lookback.
- **Wick Low** is the lowest post-onset intrabar low; it is descriptive and is not the recovery anchor.
- **Structural Low** is the lowest post-onset close confirmed by subsequent closes above it.
- **Recovery** measures progress from the structural low back toward the FOMO high.
- **EMA200 interaction** distinguishes testing, reclaiming, holding, and rejecting the slow trend level.

## Current research result

**The project is a monitoring and research system, not a validated trading strategy.**

The first pre-registered Frozen V1 OOS test used a Top-100, pre-onset point-in-time universe. The development-sample Recovery Slope 2h hypothesis did not replicate:

```text
Usable OOS events:         21
Median event IC:           -0.0824
Median top-bottom spread:  -1.291%
Primary result:            FAILED_TO_REPLICATE
```

The secondary retention/EMA-hold hypothesis also failed. These negative results do not invalidate the terminal's descriptive use for monitoring market state, recovery geometry, and cross-sectional structure; they do mean that the tested predictive Alpha claim is unsupported.

See [docs/RESEARCH.md](docs/RESEARCH.md) and the immutable artifacts under `research/output/oos/frozen-v1/`.
Market-structure coverage methodology is documented separately in
[docs/RESEARCH_V2.md](docs/RESEARCH_V2.md).

## Installation

Use Node.js 26 for the built-in SQLite runtime and TypeScript analysis worker.

```bash
npm ci
```

The [Rust calculation engine](docs/DEPLOYMENT.md#rust-snapshot-engine) supports a persistent native snapshot worker and parallel historical features. Venue processing and the browser demo use WebAssembly. Run `npm run verify:core` with Rust and C build tools to build and test both modules. Docker builds them automatically. Source-only installs can use TypeScript.

Open **Venue Health → L2 Order Book** in the live terminal to inspect synchronized depth. Use **L2 Replay** for recorded depth. **L3 Orders** uses public Bitfinex R0 by default. **L3 Replay** steps through saved revisions. Binance, OKX and Bybit show **Disconnected** until you connect an authorized MBO adapter. Hyperliquid requires a node with `l4Book` and records block-end snapshots. See [order source setup](docs/STREAMING.md#optional-order-sources). The backend adds continuous recording and optional node or licensed sources. The [L2 archive](docs/STREAMING.md#recording-and-replaying-l2) and [L3 archive](docs/STREAMING.md#recording-and-replaying-l3) default to 256 MiB each.

No Binance credentials are required. The backend uses public USD-M Futures endpoints.

## Development

Run the API and web application together:

```bash
npm run dev
```

The live API is the default. The backend loads the project-root `.env` at startup.
Explicit process variables take precedence. To run a labelled offline demo, use

```bash
VITE_DATA_SOURCE=mock npm run dev:web
```

Or separately:

```bash
npm run dev:web
npm run dev:api
```

Copy `.env.example` to `.env` only when local overrides are needed. `.env` files are ignored.

For a direct production process or a non-root Docker deployment with persistent
SQLite storage and health checks, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
The public-data credential and no-execution boundary is documented in
[docs/SECURITY.md](docs/SECURITY.md).

## Verification

```bash
npm run verify
```

This runs frontend/backend type checks, lint, deterministic repository tests, model tests, the legacy-versus-feature-matrix research regression, and a production build. It does not download historical data or run the Frozen OOS/sensitivity suites.

## Data source

The live backend uses public Binance USD-M Futures exchange information, ticker, and 15-minute kline data. Historical research can use public Binance historical data archives. This project is not affiliated with or endorsed by Binance.

Local market-data caches, historical contract caches, build output, dependencies, and large raw research rows are excluded from Git. Development reports can be regenerated with the explicit `research:*` commands in `package.json`. The long-running Frozen OOS command is intentionally excluded from `npm run verify`; run it only in a disposable clone or separate output workflow because the checked-in Frozen V1 artifacts are immutable.

## Research

[Compare Fibonacci and R recovery levels](docs/FIB_RESEARCH.md) in **Event History → Fib / R Backtest** or replay the historical membership ledgers with `npm run research:fib`. The exploratory study is separate from the frozen validation below.

The development period and OOS period are separated by the frozen specification at `research/specs/frozen-v1.json`. Historical universes use only information available before the relevant event anchor. Evaluation begins at `eventDetectedAt`, and event-equal aggregates prevent a single crash with many symbols from masquerading as many independent macro observations.

The repository retains compact Frozen V1 artifacts. Large factor-observation tables, full stress diagnostics, historical candles, and caches remain local-only.

## Limitations

- Sector taxonomy is static, and many symbols remain in `Other`.
- Historical delisted-contract eligibility is reconstructed from archive-month availability rather than exact intramonth listing timestamps.
- The system does not execute trades. Scanner fee inputs are operator-configured,
  and book-walk slippage is a bounded snapshot estimate rather than a fill guarantee.
- Stablecoin/quote conversion, authenticated fee tiers, private account state,
  hedge execution and order books predating local capture are unavailable. Cross-exchange
  exit estimates assume convergence and unchanged relative book depth. See
  [the round-trip model](docs/ARBITRAGE.md).
- Recovery-derived factors are descriptive unless independently validated; Frozen V1 did not validate Recovery Slope 2h as Alpha.
- Research results do not include execution costs unless an artifact explicitly states otherwise.

## Roadmap

- **v0.1** — Research MVP.
- **v0.2** — Market-structure explanatory data.
- **v0.3** — Multi-exchange research.
- **v0.4 — COMPLETE** — Full monitoring terminal across market structure, relative
  value, workspaces, venue health, and operations.
- **v0.5** — Worker-based recovery analysis, archived structure and automated releases.
- **v1.0** — Stable interfaces, upgrade and restore guides, bilingual demo.
- **v1.0.2** — Faster long-event updates, disk warnings, cooldown stress reports and explicit breadth denominators.
- **v1.0.1** — Altcoin Market Terminal, public live data and Simplified Chinese.

No profitability claim is implied by this roadmap.
