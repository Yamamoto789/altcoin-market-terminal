# Backend contract required — Altcoin Market Terminal

For whoever implements the real Binance Futures backend. The UI is already
written against `RotationRepository` in [`types.ts`](./types.ts); implement that
interface and nothing in the components changes.

Read this alongside `types.ts` — this document explains **where each field comes
from, how often it must change, and what breaks if you get it wrong**. `types.ts`
is authoritative for names and shapes.

---

## 0. Units and conventions — non-negotiable

| | |
|---|---|
| Percentages | whole numbers. `-31.4` means −31.4%. Never `-0.314`. |
| Ratios | `0..1`. `pathEfficiency: 0.81`, `takerBuyRatio: 0.61`. |
| Z-scores | standard deviations, unrounded. |
| Durations | hours, float. `t80Hours: 9.5`. `null` = never reached — **never `0`, never `-1`**. |
| Timestamps | epoch **milliseconds**, UTC. Never strings, never seconds. |
| Prices | raw numbers at full precision. The UI formats; the API must not. |
| Missing | `null`. Never `0`, never `"N/A"`, never omitted. |

Sending a pre-formatted string for a numeric field is a contract violation — the
UI sorts, colours and thresholds on these values.

---

## 1. The event is the anchor

Every recovery, alpha and rank number is meaningless without an event. The
detector defines a window; everything else is relative to it.

**Detection** (the rule the "no active event" state describes): an event episode
opens when the configured explicit median/breadth conditions are satisfied on a
closed bar with sufficient cross-sectional coverage. `eventDetectedAt` is the
closed-bar information time when that signal first became knowable.
`eventOnsetAt` is an earlier retrospective deterioration estimate used for crash
geometry only. The legacy `startedAt` aliases onset for existing clients.
`stressPeakAt` is independently measured inside the episode. All per-symbol
crash anchors use onset, while every tradable research horizon starts at
`eventDetectedAt`.

**Per symbol, inside the window:**

| Anchor | Definition | Why it matters |
|---|---|---|
| `fomoHigh` | highest **high** in the pre-crash expansion leg | the 100% recovery level |
| `fomoHighAt` | its bar open time | |
| `wickLow` | lowest **low** in the crash leg | the liquidation print — displayed, but **never** the recovery anchor |
| `structuralLow` | lowest **close** in the crash leg, confirmed by ≥2 subsequent closes above it | the 0% recovery anchor. Getting this wrong corrupts every downstream metric |
| `crashLowAt` | its bar open time | t=0 for T25/T50/T80/T100 |

`drawdownPct = (structuralLow − fomoHigh) / fomoHigh × 100`
`recoveryPct = (last − structuralLow) / (fomoHigh − structuralLow) × 100`

The wick/structural distinction is the single most important thing to implement
correctly. Anchoring recovery on the wick low inflates every recovery figure and
makes the whole ranking wrong.

---

## 2. Endpoints, per page

The terminal requests `view=2` on the overview, rotation and map routes. The original map projects recovery alpha, and old clients retain legacy empty numeric summaries. The always-on `/api/market/status` carries `regimeV2` as defined in [regime.ts](regime.ts). See [the rule reference](../docs/REGIME_V2.md).

Suggested REST shape. If you prefer one aggregated endpoint per page, keep the
payload shapes identical.

### `GET /api/events/active` → `MarketEvent | null`
**Feeds:** Overview header, regime chip on every page, event selector.
**Refresh:** every **60s** (poll) or push on regime change.
**Null is a first-class response** — render the "no active event" state.

### `GET /api/events/:id/overview?view=2` → `OverviewSnapshot`
**Feeds:** the entire Overview page.
**Refresh:** every **60s**. Recompute on the model cadence (15m), interpolate nothing.
**Cost note:** this is a full-universe aggregate. Compute it once per model tick
server-side and cache it — do not recompute per request.

Contains: `event`, `breadth` (6 metrics + 48h timeline at 15m = 192 points),
`recoveryDistribution`, `crashDistribution`, `sectors[7]`, `topAlpha[6]`, `bottomAlpha[6]`.

Distribution bucket boundaries are **fixed** — do not make them adaptive, the UI
labels them:
- recovery: `<20 | 20-50 | 50-80 | 80-100 | ≥100`
- crash: `15-20 (MILD) | 20-30 (CRASH) | 30-50 (SEVERE) | ≥50 (EXTREME)`

Each bucket holds `lower <= value < upper`, so exactly 100% recovery and an
exactly 50% drawdown fall in the last bucket. An open end is `null`, never
`Infinity`, which JSON cannot carry. The first recovery bucket has `lower: null`
because recovery can be negative. Recovery statistics keep their sign. Crash
statistics are drawdown depths: a median of `18.7` means −18.7%.

### `POST /api/events/:id/rotation?view=2` → `RotationPage`
Body is `RotationQuery`. POST because the filter set is structured.
**Feeds:** the Rotation ranking table + its footer aggregates.
**Refresh:** metric recompute every **15m** (model tick); `lastPrice` and
`change24hPct` via WebSocket at **1s**.

Return the **full** `RecoveryAsset` for every row — the split-view inspector reads
from the row that is already loaded and must never trigger a second fetch on
select. 284 full rows is ~180KB of JSON; that is fine, and it is what makes the
scanning loop instant.

`summary` is computed over the **filtered** set, not the universe.

### `GET /api/events/:id/symbols/:symbol` → `SymbolDetail`
**Feeds:** Symbol Detail page.
**Refresh:** series appended on each closed 15m bar; metrics recomputed with it.

- `series.candles` — ascending by `t`, **no gaps**. If the exchange returns a gap
  of >3 bars, reject the symbol into `coverage.excluded` rather than interpolating.
- `series.ema20` / `ema200` — index-aligned with `candles`, `null` during warm-up.
  Compute over ≥200 bars of history **before** the visible window; do not seed the
  EMA from the first visible bar.
- `series.markers` — every `t` must land exactly on a candle open time.
- `relativeStrength` — all four curves normalised to `100` at **this symbol's**
  `crashLowAt`, not at a universe-wide timestamp.
- `recoveryPath` — one point per bar since the structural low.

### `GET /api/events/:id/map?view=2&sector=` → `{ points, quadrants }`
**Feeds:** Market Map.
**Refresh:** **60s**. Derived from the same model tick as rotation — the two
screens must never disagree.

- `x` is `recoveryPercentile`. Equal recoveries share the mid-rank percentile, so
  a one-symbol or fully tied event sits at 50.
- `y` is `momentum1hVsEventPct`: the trailing 1h close-to-close return minus the
  event cohort median, in percentage points. Every symbol is read at the same two
  closed bars. `y` must never be derived from recovery, which `x` already ranks.
- `y` is `null` when a symbol lacks either close, or when the event was archived
  before the field existed. Return the point as `UNAVAILABLE`. Never send zero.
- Both axes are relative to the whole event. Sector and liquidity filters remove
  points without moving the rest.

`quadrants` always has six rows: the four sides of the two medians
(`HIGH_RECOVERY_1H_ABOVE`, `HIGH_RECOVERY_1H_BELOW`, `LOW_RECOVERY_1H_ABOVE`,
`LOW_RECOVERY_1H_BELOW`), `NEUTRAL` for `x = 50` or `y = 0`, and `UNAVAILABLE`.
Counts sum to the number of points. A median is `null` when there is nothing to
measure. The names describe two readings and carry no forecast or trade signal.

### `GET/PUT /api/watchlist` → `string[]`
Per user. **Refresh:** on demand.

### `GET /api/arbitrage/:kind` → `ArbitrageOpportunity[]`
**Q4.** Return `501 NOT_IMPLEMENTED` today — the UI renders the reserved layout.
Field-level contract is in `types.ts` and on the Arbitrage artboard.

---

## 3. Real-time channel

One WebSocket, `/ws/events/:id`:

| Message | Contents | Rate |
|---|---|---|
| `price` | `{symbol, lastPrice, change24hPct}[]` | ≤1/s, batched |
| `metrics` | full `RecoveryAsset[]` for changed symbols | on each 15m close |
| `regime` | `{regime, since}` | on change |
| `coverage` | `UniverseCoverage` | on change |

Client contract: price ticks update **values in place** and must never re-sort the
table. Re-ranking happens on `metrics` or on explicit user action.

Emit `FeedStatus` transitions so the UI can drive the STALE ribbon and the
reconnect countdown. Mark data stale at **>90s** without a message.

---

## 4. Refresh cadence summary

| Data | Cadence | Source |
|---|---|---|
| `lastPrice`, `change24hPct` | 1s | WS `!ticker@arr` |
| Recovery / alpha / trend metrics | 15m (bar close) | model tick |
| Breadth, distributions, sectors | 15m, served 60s | model tick, cached |
| Regime | on change (evaluated 15m) | model tick |
| Klines for detail | on bar close | REST `/fapi/v1/klines` + WS `kline_15m` |
| Funding | 30s | REST `/fapi/v1/premiumIndex` |
| Open interest | 5m | REST `/futures/data/openInterestHist` |
| Coverage | on change | model tick |

Do not recompute the full 284-symbol model per HTTP request. One scheduled tick
writes a snapshot; every endpoint reads it.

---

## 5. Binance sources

| Need | Endpoint |
|---|---|
| Universe | `GET /fapi/v1/exchangeInfo` → `contractType=PERPETUAL`, `quoteAsset=USDT`, `status=TRADING` |
| Klines | `GET /fapi/v1/klines?interval=15m&limit=500` — 500 gives EMA200 warm-up plus the event window |
| 24h stats | `GET /fapi/v1/ticker/24hr` or WS `!ticker@arr` |
| Taker buy volume | kline field 9 (`takerBuyBaseVolume`) — no extra call needed |
| Funding | `GET /fapi/v1/premiumIndex`, history `GET /fapi/v1/fundingRate` |
| Open interest | `GET /futures/data/openInterestHist?period=15m` (Q4) |
| Liquidations | WS `!forceOrder@arr` (Q4 — not available historically, must be recorded) |

**Rate limits.** 284 symbols × 500 klines is 284 requests. At weight 5 each = 1420
weight against a 2400/min IP budget. Batch across the tick, cache aggressively,
and back off on `429` / `418`. Sector mapping is **not** available from Binance —
it needs its own maintained table (CoinGecko categories or a hand-curated list),
and `Other` is the honest default, not a dumping ground.

---

## 6. Derivations the backend owns

The UI computes **nothing**. These all arrive computed:

| Field | Formula |
|---|---|
| `crashZ` | cross-sectional z-score of `drawdownPct` across the event universe |
| `recoveryPercentile` | rank of `recoveryPct` within the computed set, 0..100 |
| `t25/50/80/100Hours` | hours from `crashLowAt` to the first **close** ≥ that level; `null` if never |
| `pathEfficiency` | `\|last − structuralLow\| / Σ\|close_i − close_{i-1}\|` since the low, 0..1 |
| `deleveragingAlphaPct` | symbol recovery − universe **median** recovery path, over the same window |
| `alphaZ` | cross-sectional z-score of `deleveragingAlphaPct` |
| `vsBtcPct` / `vsEthPct` | symbol return − BTC/ETH return, both measured from `crashLowAt` |
| `vsSectorPct` | symbol return − sector median return from `crashLowAt` |
| `volumeZ` | z-score of interval volume vs the 30d same-interval baseline |
| `takerBuyRatio` | Σ takerBuyBase / Σ volume, cumulative since `crashLowAt` |
| `maxRecoveryPct` | highest `recoveryPct` reached since the low — exposes give-back, and `EMA200_REJECTED` depends on it |
| `rotationRank` | ordering only. Publish the formula in the response so the UI can show it in a tooltip |

### EMA state machine

Evaluate in this order; first match wins:

```
price > fomoHigh          and price > ema20 > ema200   → LEADER
price > ema20 > ema200                                 → TREND_RECOVERED
price > ema200, ema20 > ema200, price <= ema20         → HOLDING_EMA200
price > ema200            and ema20 < ema200           → RECLAIM
crossed above ema200 since crashLow, then closed back
  below and held below for ≥3 bars                     → EMA200_REJECTED
price within 1% below ema200                           → TESTING_EMA200
price > ema20             and price < ema200           → BOUNCE
otherwise                                              → BROKEN
```

`EMA200_REJECTED` is **stateful** — it needs the interaction history since
`crashLowAt`, not just the current bar. Persist `ema200TestedAt`,
`ema200ReclaimedAt`, `ema200RejectedAt`.

---

## 7. Failure behaviour

Per-symbol failures must **not** fail the request. Return what computed, plus:

```ts
coverage: {
  requested: 284,
  computed: 242,
  excluded: [
    { reason: 'insufficient history', count: 31, symbols: [...] },  // <200 klines
    { reason: 'no structural low',    count: 8,  symbols: [...] },
    { reason: 'kline gap',            count: 3,  symbols: [...] },
  ]
}
```

When `computed < requested`, percentiles and z-scores rank against the **computed**
set only, and the UI discloses that. Never silently rank against a partial universe.

Every response carries `computedAt` and `stale`. `stale: true` renders the STALE
ribbon rather than an error — a frozen snapshot is more useful to a trader than
an empty screen.

---

## 8. Explicitly out of scope for the rotation model

Arbitrage, funding and basis metrics are a **separate alpha engine**. They must
not appear on `RecoveryAsset` and must never be an input to `rotationRank`.
Dislocation alpha is priced from venue microstructure, not from the deleveraging
event; folding them together would make both numbers unreadable.
