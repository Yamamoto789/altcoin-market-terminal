# UI v0.4 — Implementation Handoff

**Status: FROZEN.** Approved 2026-08-24. This document and the artboards under
[`design/v0.4/`](../design/v0.4/) are the visual source of truth for the v0.4
implementation.

Implementation reproduces this design. It does not reinterpret it. Where this
document and an opinion disagree, this document wins; where this document and
the artboards disagree, the artboards win.

| | |
|---|---|
| Spec ID | `design-v0.4` |
| Spec hash | `d4a2b2b857e69bc92981132fa6d776f642b85e127c7ec5dbbd44f9e68469dd00` |
| Manifest | [`design/v0.4/FROZEN.json`](../design/v0.4/FROZEN.json) |
| Canvas | https://claude.ai/code/artifact/f9ef2930-57a5-48a4-ac6d-1840eb8a42e3 |
| Scope | UI/UX only |
| Extends | [`DESIGN_FREEZE_v0.1.1.md`](./DESIGN_FREEZE_v0.1.1.md) — still in force, not superseded |
| Companion | [`UI_ARCHITECTURE.md`](./UI_ARCHITECTURE.md) — §4 interaction rules and §5 state behaviour still apply |
| Viewports | 1440 primary, 1280 secondary |

Verify at any time:

```bash
node -e "const c=require('./design/v0.4/FROZEN.json'),h=require('crypto'),f=require('fs');let ok=true;for(const a of c.artboards){const s=h.createHash('sha256').update(f.readFileSync('design/v0.4/'+a.file)).digest('hex');if(s!==a.sha256){console.error('DRIFT',a.file);ok=false}}console.log(ok?'v0.4 design freeze intact':'V0.4 DESIGN FREEZE VIOLATED')"
```

---

## 1. What v0.4 changes, and what it must not

### Preserved exactly — do not touch

- **Design tokens.** Every value in `src/index.css` is unchanged. The artboards
  and the stylesheet agree on every colour, font and size.
- **Shell geometry.** 40px top bar, 176px nav rail, 24px status bar, 108px
  header band, 62px strip below it, 28px panel headers, 26px table rows.
- **Badge system** and the `.b-*` classes, including the v0.1.1 `INACTIVE`
  variant.
- **EMA20 `#9B7BE0`, EMA200 `#E4EAF2`**, everywhere they appear.
- **`EN | 繁中` selector** — position, two-segment markup, `aria-pressed`,
  keyboard contract, local-storage persistence.
- **The v0.1.1 state contract.** `modelReady === false` is never, on its own, a
  reason to show loading. Feed health, event state and recovery-model status
  remain separate facts.
- **Rotation's scanner**, including all 16 v0.1.0 columns and the quick filters.
- **Market Map's recovery scatter**, including the fixed quadrant split at
  `recoveryPercentile = 50` and `deleveragingAlpha = 0`.

### Added by v0.4

| Addition | Where |
|---|---|
| Four nav groups: `MARKET` / `RELATIVE VALUE` / `WORKSPACE` / `SYSTEM` | nav rail |
| `Venues` cell in the top bar; venue strip in the nav-rail footer | shell |
| `.sec` section band (30px) plus its 3px region rail | Overview, Market Map, Symbol Detail |
| `.q-*` data-quality chips | everywhere a value has a freshness or coverage state |
| `.ms-*` market-structure state badges | Market Structure, Rotation, Watchlist, Symbol Detail |
| `.cls-*` opportunity classification badges | Arbitrage, Opportunity Detail, Symbol Detail |
| `--op` operational blue `#74ADDA` | promoted from the existing `b-monitor` / `b-reclaim` / `b-load` badge blue — **not a new colour** |
| `table.rt td.wrap`, `table.rt tr.tall` | prose cells in reference tables |
| `table.rt th.fence`, `table.rt td.fence` | a fenced column group |

### Prohibited

- Any change to `server/config/model.ts` thresholds or
  `server/domain/eventDetector.ts`.
- Any change under `server/research/`, to `research/specs/frozen-v1.json`, or to
  the Frozen V1 integrity artifacts.
- Any change to `design/v0.1.1/` or `handoff/DESIGN_FREEZE_v0.1.1.md`.
- Trade execution, order placement, private-account or credential paths.
- A composite market-structure score, or ordering any table by state.
- Rendering `null` as `0`.

---

## 2. Routes

```
/                                     → redirect to /overview

MARKET
/overview                             OverviewPage
/market-structure                     MarketStructurePage
/market-structure?symbol=SUIUSDT      MarketStructurePage, evidence panel open
/rotation                             RotationPage
/rotation?symbol=SUIUSDT              RotationPage, inspector drawer open
/map                                  MarketMapPage        (?mode=recovery default)
/map?mode=market-structure            MarketMapPage, structure mode

RELATIVE VALUE
/basis                                BasisPage            (?pair=perp-perp default)
/basis?pair=spot-perp|future-perp     BasisPage, other pair types
/funding                              FundingPage          (?view=matrix default)
/funding?asset=SUI                    FundingPage, detail panel bound
/arbitrage                            ArbitragePage        → redirect to /arbitrage/cross-exchange
/arbitrage/:kind                      kind ∈ cross-exchange | funding | basis
/arbitrage/:kind/:id                  OpportunityDetailPage

WORKSPACE
/watchlist                            WatchlistPage
/alerts                               AlertsPage           (?view=rules default)
/alerts?view=triggered|acknowledged   AlertsPage, other views
/alerts/rules/:id                     AlertsPage, editor bound

SYSTEM
/venues                               VenueHealthPage
/operations                           OperationsPage

CONTEXTUAL
/symbol/:symbol                       SymbolDetailPage
/events                               EventArchivePage
```

Query parameters that must round-trip through the URL (shareable screens):

```
?event=EVT-2608-24A     active event; defaults to the live one
?sector=AI              All | L1 | L2 | Meme | DeFi | AI | Gaming | Other
?state=SHORT_COVERING   market-structure state filter
?oi=up|down|any         OI direction filter
?funding=elevated|controlled|negative|any
?completeness=60        minimum data completeness, percent
?window=4h              market-structure evaluation window
?quick=LEADERS          Rotation quick filter
?sort=recoveryPct&dir=desc
?q=SUI                  symbol search
?symbol=SUIUSDT         panel / drawer selection
?mode=recovery          Market Map mode
?pair=perp-perp         Basis pair type
?notional=10000         Arbitrage decision notional
?actionable=1           Arbitrage actionable-only filter
```

**Symbol Detail and Opportunity Detail are not nav items.** They are reached
from a row, a bubble, a watchlist entry or an asset link. `Esc` returns to the
caller with scroll position and selection intact.

---

## 3. Page hierarchy

```
<AppShell>
  <TopBar>          brand · module title · Event · Recovery Model · Venues
                    · EN|繁中 · feed · UTC clock
  <NavRail>         four groups · venue strip · chart legend
  <Outlet/>
  <StatusBar>       context cells · keyboard hints

OverviewPage
  <MarketStatusBand>      108px · 6 stat cells
  <MonitorStrip>          62px · 5 axis cells      (NO_ACTIVE_EVENT)
  <RegimeTrack>           62px · 6 phases          (ACTIVE_EVENT)
  <SectionBand kind="current-market">
  <SectionRegion rail="--op">
    <DistributionPanel>  <StressBreadthPanel>  <StressConditionsPanel>
    <EmaStructurePanel>  <VolumePanel>         <TakerFlowPanel>
    <ExtremesTable kind="weakest">             <ExtremesTable kind="strongest">
  <SectionBand kind="event-recovery">
  <SectionRegion rail="--accent">              (ACTIVE_EVENT)
    <RecoveryDistribution> <CrashSeverity>     <RecoveryMilestones>
    <SectorRecovery>       <RelativeStrength>  <EventTiming+StressDiagnostics>
  <EventRecoveryInert>                         (NO_ACTIVE_EVENT)

MarketStructurePage
  <StateDistributionBand>  6 states · stacked share bar · glosses
  <StructureFilterBar>     two rows: search + selects, then state chips
  <StructureTable>         13 columns
  <StructureFooter>        row counts and the published thresholds
  <EvidencePanel>          492px, URL-driven          (detail route)

RotationPage
  <EventSelectorBand>      46px · live + historical events
  <FilterBar>              two rows, unchanged from v0.1.0
  <RankingTable>           17 columns (16 + fenced Market Structure)
  <InspectorDrawer>        396px overlay
  <TableFooterStrip>       aggregates over the FILTERED set

MarketMapPage
  <MapModeBar>             Recovery | Market Structure · sector chips
  <SectionBand kind="mode">
  <BubbleScatter>          per mode · quadrant fills and labels
  <QuadrantBreakdown> | <StateBreakdown>
  <SelectedSymbolCard> | <ModeExplainer>

BasisPage
  <PairTypeBar>            Perp↔Perp | Spot↔Perp | Dated Future↔Perp
  <CoverageBand>           92px · 6 stat cells + executable-inputs caveat
  <LegGroupHeader>         Leg A | Leg B | Comparison
  <PairTable>              15 columns
  <UnsupportedLedger>      112px · venue · capability · reason · count

FundingPage
  <FundingViewBar>
  <DifferentialCaveatBand> 56px · amber rail
  <FundingMatrix>          11 columns
  <PerVenueDetailPanel>    452px · rows + differential bars + timing

ArbitragePage
  <KindTabs>               CROSS_EXCHANGE | FUNDING | BASIS
  <ClassificationBand>     132px · counts · 6 gates · blocker histogram
  <OpportunityTable>       16 columns · classification rail
  <FeeContractStrip>       96px · configured fees + the unknown-fee rule

OpportunityDetailPage
  <OpportunityHeader>      118px · 6 headline cells
  <DepthLadder>            10 columns × 6 notionals
  <EdgeWaterfall>          raw → gross → fees → slippage → net
  <BookSnapshot>           buy book | sell book
  <GateChecklist> <FeeBreakdown> <FundingTiming> <RiskAndQuality>

WatchlistPage / AlertsPage / VenueHealthPage / OperationsPage / SymbolDetailPage
  — see §5 for their tables and §11 for their data sources.

shared
  <SectionBand> <SectionRegion>
  <QualityChip kind="FRESH|STALE|MISSING|PARTIAL|FUTURE_TIMESTAMP|UNSUPPORTED">
  <StructureStateBadge> <ClassificationBadge> <StateBadge>
  <MetricGroup> <MetricRow> <Histogram> <MiniBar> <Sparkline>
  <FilterChip> <FilterSelect> <SkeletonRow> <EmptyState>
  <ErrorPanel> <StaleRibbon> <CoverageWarning> <UnsupportedLedgerRow>
```

---

## 4. Layout measurements

Everything below is fixed. Nothing here scales with viewport.

| Element | Size | Note |
|---|---|---|
| Top bar | 40px | unchanged from v0.1.1 |
| Nav rail | 176px | unchanged |
| Status bar | 24px | unchanged |
| Header band | 108px | unchanged; 6 stat cells |
| Monitor strip / regime track | 62px | unchanged |
| Section band `.sec` | 30px | **new** |
| Section rail | 3px | **new**; full height of the region |
| Panel header `.ph` | 28px | unchanged |
| Table header row | 28px | 30px → 28px |
| Table body row | 26px | unchanged |
| Filter bar, one row | 46px | **new** |
| Filter bar, two rows | 70px (Market Structure) / 76px (Rotation) | |
| Content width at 1440 | **1264px** | 1440 − 176 |
| Content width at 1280 | **1104px** | 1280 − 176 |
| Rotation inspector drawer | 396px overlay | never a modal |
| Market Structure evidence panel | 492px | |
| Funding detail panel | 452px | |
| Arbitrage / Opportunity right column | 440px | |
| Watchlist alerts panel | 352px | |

Section-band colours, by region:

| Region | Rail | Where |
|---|---|---|
| Current Market | `--op` `#74ADDA` | Overview |
| Event Recovery | `--accent` `#C99A3A` | Overview, active event |
| Event Recovery, no event | `#2A323C` | Overview, no event |
| Mode · Recovery | `--accent` | Market Map |
| Mode · Market Structure | `#A98BE8` | Market Map |
| Price / Recovery | `--accent` | Symbol Detail |
| Market Structure | `#A98BE8` | Symbol Detail |
| Positioning | `#5B93C4` | Symbol Detail |
| Event Context | `--accent` | Symbol Detail |
| Relative Value | `--op` | Symbol Detail |

---

## 5. Table columns

Widths are from the artboards and are authoritative. Every table is
`table-layout: fixed` with `width: 100%`; the width sum must stay **under** the
container, or every cell silently scales down and truncates.

### Market Structure — 13 columns, 1184px

`Symbol 112 · Price Δ 74 · OI Δ 74 · Funding 84 · Fund Δ 76 · Taker Imb 80 ·
Long Liq 92 · Short Liq 92 · Liq Imb 74 · Liq Cov 82 · State 130 (fence) ·
Completeness 118 · Freshness 96`

Evidence-panel variant — 9 columns, 730px: drops `Long Liq`, `Short Liq`,
`Liq Imb`, `Liq Cov` and narrows the rest.

### Rotation — 17 columns, 1262px

`# 38 · Symbol 104 · Price 82 · 24H 62 · Drawdown 66 · Recovery 66 ·
Rec %ile 58 · T80 52 · Alpha 60 · Alpha Z 56 · Sector RS 60 · Vol Z 50 ·
Taker Buy 82 · Crash 76 · Recovery 94 · EMA State 126 · Market Structure 130 (fence)`

The Market Structure column is **fenced** by a left border and is a column only.
It is never an input to `rotationRank` and never changes row order.

### Basis — 15 columns, 1262px

`Asset 72 · Venue A 88 · Market 70 · Bid 74 · Ask 74 · Venue B 88 (fence) ·
Market 70 · Bid 74 · Ask 74 · Raw Basis 72 (fence) · Exec. Directional 102 ·
Quote Age 62 · Funding Timing 112 · Quality 78 · Risk Flags 152`

Unsupported ledger — 4 columns, 486px: `Pair Type 120 · Venue 150 ·
Capability 120 · Pairs Withheld 96`.

### Funding — 11 columns, 810px

`Asset 58 · Binance 74 · OKX 74 · Bybit 74 · Hyperliquid 74 · Max − Min 76 (fence) ·
Annualised Δ 80 · Long / Short 80 · Next Funding 84 · Interval 58 · Quality 78`

Per-venue detail — 7 columns, 432px: `Venue 88 · Market 44 · Rate 68 ·
Interval 56 · Mark 60 · Index 60 · Fresh 56`.

### Arbitrage — 16 columns, 1260px

`Class 108 · Asset 62 · Direction 122 · Markets 74 · Buy Ask 74 · Sell Bid 74 ·
Raw Basis 66 · Gross 70 · Fees 74 · Slip 62 · Net Edge 70 (fence) · Depth 62 ·
Fund Δ 68 · Age 50 · Fresh 84 · Risk Flags 140`

`Risk Flags` shows the **primary blocker plus `+N`**. The full list lives on the
opportunity detail row. Do not truncate an enum identifier to make it fit.

### Opportunity Detail depth ladder — 10 columns, 808px

`Notional 78 · Buy VWAP 86 · Buy Slip 66 · Sell VWAP 86 · Sell Slip 66 ·
Total Slip 70 · Net Edge 74 (fence) · Avail. Depth 88 · Capacity 76 ·
Liquidity 118`

Rows: `$1k · $5k · $10k · $25k · $50k · $100k`. The decision notional (default
`$10k`) carries an accent left rail and `.sel` row styling.

### Watchlist — 12 columns, 910px

`· 28 · Symbol 102 · Price 82 · 24H 56 · Recovery 62 (fence) · %ile 50 ·
Market Structure 126 (fence) · Funding 72 · OI Δ 4h 66 · Venue 74 (fence) ·
Freshness 66 · EMA State 126`

### Alerts

Rules — 8 columns, 842px: `On 44 · Type 196 · Symbol 88 · Venue 78 ·
Parameters 218 · Last Trigger 80 · Events 46 · Actions 92`

Events — 7 columns, 858px: `Status 108 · Triggered 88 · Type 184 · Symbol 86 ·
Venue 94 · Payload 214 · Acknowledge 84`

### Venue Health

Capability and market-type matrices — 5 columns, 640px: `Capability 172 ·
Binance 112 · OKX 112 · Bybit 112 · Hyperliquid 132`

Transport — 8 columns, 590px: `Origin 130 · Queue 44 · In Flight 60 ·
Circuit 84 · Last OK 66 · Last Fail 66 · Fails 44 · Last Error 96`

### Symbol Detail

Venue quotes — 10 columns, 804px: `Venue 104 · Market 70 · Bid 88 · Ask 88 ·
Mid 80 · Basis to FV 88 · Funding 76 · Interval 66 · Age 66 · Quality 78`

Opportunity cross-link — 4 columns, 414px: `Class 96 · Direction 118 ·
Net Edge 62 · Blocker 138`

### Overview extremes — 8 columns, 580px

`Symbol 94 · Price 76 · 6h 60 · DD 6h 66 · vs EMA20 70 · vs EMA200 74 ·
Taker 60 · Quality 80`

---

## 6. Status and badge semantics

### The colour contract

| Colour | Reserved for | Never used for |
|---|---|---|
| `--up-hi` `#43C892` / `--down-hi` `#DB6660` | **measured directional change** — price, OI, returns, alpha, imbalance | classification, market-structure state, data quality |
| `--op` `#74ADDA` | **operational quality satisfied** — ACTIONABLE, DETECTOR ARMED, monitoring | anything implying profit |
| `--accent` `#C99A3A` | the event, and the primary action | a market direction |
| `#A98BE8` | market structure as a domain | |
| `--ink` `#CDD5DF` | a measurement that must not read as a signal | |

The single most important application: **`-9.55%` renders in base ink, never in
`--down` red.** It is a measurement, not a signal. This is inherited unchanged
from v0.1.1 and extends to every stress candidate and every raw basis.

### Market-structure states — `.ms-*`

| State | Class | Colour | Reads as |
|---|---|---|---|
| `RISK_REBUILD` | `.ms-risk` | `#74ADDA` | leverage rebuilding |
| `SHORT_COVERING` | `.ms-short` | `#A98BE8` | OI contracting into a rally |
| `LEVERAGED_CHASE` | `.ms-chase` | `#D2AB4E` | OI and funding both extending |
| `FAILED_RECOVERY` | `.ms-failed` | `#DC8A55` | OI rising into weakness |
| `NEUTRAL` | `.ms-neutral` | `#939DAB` | no stronger definition matched |
| `INCOMPLETE` | `.ms-incomplete` | `#565E6A` | a critical input missing or stale |

These are **descriptive**. The ramp deliberately avoids green and red so that no
state can be read as buy or sell. There is no composite score, no ranking by
state, and no sort order that implies one state is better than another.

### Opportunity classification — `.cls-*`

| Value | Class | Treatment |
|---|---|---|
| `ACTIONABLE` | `.cls-act` | filled `#74ADDA` on `#0A1620`; row keeps the panel background; 3px `--op` left rail |
| `THEORETICAL` | `.cls-theo` | `#8A94A2` on `#0F1318`; row carries `.hatch`; 3px `#20262E` left rail |

`ACTIONABLE` means the six execution-quality gates were satisfied. It is **not**
a profit guarantee, a fill guarantee, or a convergence claim, and the page says
so above the table. `FUNDING` and `BASIS` opportunity types are `THEORETICAL`
by construction — exit and convergence cost are not modelled, and the median
reference is not an executable leg.

### Data quality — `.q-*`

| Chip | Condition | Budget | Consequence |
|---|---|---|---|
| `FRESH` `.q-fresh` | `FRESH` | per field | eligible for every classification |
| `STALE` `.q-stale` | `STALE` | 10s top of book, 120s REST | row persists with its real age; cannot be ACTIONABLE |
| `MISSING` `.q-missing` | `MISSING` | — | em-dash; blocks derived figures |
| `PARTIAL` `.q-partial` | `PARTIAL_COVERAGE` | liquidation coverage `FULL`/`PARTIAL`/`NONE` | full-window metrics null; observed-window metrics keep real values |
| `FUTURE TS` `.q-future` | `FUTURE_TIMESTAMP` | 5s tolerated clock lead | blocks executable-input and actionable outright; never clamped to FRESH |
| `UNSUPPORTED` `.q-unsup` | `UNSUPPORTED` | — | explicit ledger row; never hidden, never blank |

A per-row quality chip earns its place only where rows differ. Where a whole
panel shares one quality, state it once in the panel header (`ALL FRESH`).

### Data completeness

The market-structure confidence figure is labelled **Data Completeness** and
carries `DATA_COMPLETENESS_ONLY` next to it. The string **Signal Confidence** is
forbidden anywhere in the product, as are direction probability, expected return
and trade conviction readings of that number.

---

## 7. Null and zero

`null` is unavailable. `0` is a measured zero. They never render the same way.

| Context | `0` | `null` |
|---|---|---|
| numeric table cell | `0.0000%` in `--ink` | `—` in `#3A424D` (`.dash`) |
| taker fee | `0.0000%` | `UNKNOWN` in `--ink-3` |
| a value the backend tried and failed to obtain | — | `UNAVAILABLE` |
| a capability the venue does not offer | — | `UNSUPPORTED` chip + ledger row |
| a value deliberately withheld in this state | — | `not published` |
| `T25/T50/T80/T100` hours | `0.0h` — reached on the first bar | `—` — never reached; never `0`, never `-1` |

Presence checks are nullish checks. Funding rate `0` and OI `0` are available
values. No missing period is ever back-filled with a fabricated zero.

---

## 8. Application states

Evaluated top to bottom, first match wins.

| State | Trigger | Skeleton | Motion | Renders | Never |
|---|---|---|---|---|---|
| `INITIALIZING` | `ready === false` or `building === true` | **yes** | `.sk`/`.sk2` pulse | chrome, columns and filters immediately; only cells are skeletons, with a determinate count | an indefinite spinner |
| `HEALTHY` | ready, not building, no error | no | none | umbrella for the four below | used alone as a page state |
| `NO_ACTIVE_EVENT` | healthy and `event === null` | no | none | CURRENT MARKET in full; EVENT RECOVERY states the detection rule and the current value | a skeleton; recovery as `0`; the word LOADING |
| `ACTIVE_EVENT` | healthy and `event !== null` | no | none | CURRENT MARKET unchanged, EVENT RECOVERY appended below it | a re-ordered page |
| `PARTIAL_DATA` | `computed < requested`, or a venue degraded | no | none | everything that computed, plus coverage counts and excluded reasons | silent ranking against a partial universe |
| `STALE` | snapshot or quote older than budget | no | none | last complete snapshot, dimmed, with its real age and a reconnect countdown | a blank table; a stale value re-marked fresh |
| `EMPTY` | a filter or list resolves to zero rows | no | none | the constraint that emptied the set, and the single relaxation that refills it, with its count | a bare "no results" |
| `ERROR` | `lastError !== null` | no | none | cause, feed status, what still works, frozen snapshot below at 40% | `EVENT NONE`; a stack trace |
| `UNSUPPORTED` | venue or instrument has no such capability | no | none | explicit ledger row: venue, capability, reason | a hidden or blank row |

**Motion is the tell.** `.sk` / `.sk2` must not render on any surface that is not
`INITIALIZING`. No page may sit in an indefinite skeleton.

**`ERROR` reports `EVENT UNKNOWN`, never `EVENT NONE`.** A feed failure is not
evidence about market stress.

Per-page terminal states are enumerated on `AppStates.dc.html`.

---

## 9. Responsive behaviour

Desktop-first, two targets. Nothing reflows, nothing stacks, no breakpoint
changes a layout's shape. Type size, row height, rail width and bar heights are
identical at both widths.

Below 1440 the response is to drop named columns in a published order and turn
the split panel into a drawer.

| Page | 1440 | 1280 | Dropped, in this order | Merged instead |
|---|---|---|---|---|
| Overview | — | — | none (panel-based) | Volume panel absorbs the taker aggregate |
| Market Structure | 13 | 10 | Long Liq · Short Liq · Liq Imb · Liq Cov | one `Liquidations` column (imbalance · short notional); Liq Cov joins Freshness |
| Market Structure detail | 9 | 7 | Taker Imb · Fund Δ | — |
| Rotation | 17 | 13 | Sector RS · Vol Z · Rec %ile · Alpha Z | — |
| Market Map | — | — | none | panels narrow; the plot keeps the remainder |
| Basis | 15 | 12 | Market A · Market B · Funding Timing | funding timing folds into Risk Flags as a chip |
| Funding | 11 | 9 | Long / Short · Interval | Interval joins Next Funding |
| Arbitrage | 16 | 12 | Raw Basis · Markets · Fund Δ · Age | quote age folds into the Fresh chip |
| Opportunity detail | 10 | 9 | Capacity | Capacity becomes a percentage suffix on Available Depth |
| Watchlist | 12 | 10 | %ile · EMA State | — |
| Venue Health | 8 | 6 | In Flight · Last Fail | — |
| Operations | — | — | none | grid stays 3 columns; panels never narrower than 340 |

A dropped column stays reachable from the column picker and from Symbol Detail.
It is never removed from the model. Column visibility and order persist per
user as local state, not server state.

Below 1280 is out of scope: the terminal must not break, but no layout is
designed for it.

---

## 10. Translation requirements

Locale IDs `en` (default) and `zh-TW`. Display text only.

**Translated:** navigation, group names, panel titles, section-band labels,
column headers, status words, empty-state copy, tooltips, button labels, and the
display strings of backend enums.

**Never translated:** `BTC` `ETH` `USDT` `USDC`, every ticker symbol,
`Binance` `OKX` `Bybit` `Hyperliquid`, `EMA20` `EMA200` `OI` `T25` `T50` `T80`
`T100` `UTC` `P25` `P10`, interval codes (`15m` `1h` `4h` `8h`), contract types
(`USDT-M PERP` `SPOT` `PERPETUAL` `FUTURE`), risk-flag identifiers, reason
codes, environment-variable names and threshold identifiers.

**The wire/display separation.** `SHORT_COVERING` stays `SHORT_COVERING` on the
wire and in every sort, filter, URL parameter and alert payload; only its
display string is localised — `Short Covering` / `空頭回補`. Display maps live in
the front end only. This is the v0.1.1 `EMA200_REJECTED` rule, extended to the
new enums.

Key v0.4 terms:

| English | 繁體中文 | Note |
|---|---|---|
| Market Structure | 市場結構 | |
| Open Interest | 未平倉量 | abbreviated `OI` stays `OI` |
| Liquidations | 清算 | |
| Taker Flow | 主動成交流 | |
| Relative Value | 相對價值 | replaces the v0.1.1 group name `Alpha Engines` |
| Basis | 基差 | |
| Arbitrage | 套利機會 | |
| Venue Health | 交易所狀態 | |
| Operations | 系統運行 | |
| Watchlist | 自選清單 | **supersedes** the shipped v0.1.1 string `觀察清單` |
| Alerts | 警報 | **supersedes** the shipped v0.1.1 string `警示` |
| Theoretical | 理論機會 | wire value stays `THEORETICAL` |
| Actionable | 可執行條件成立 | says conditions are met, not that a trade is good |
| Current Market | 當前市場 | |
| Event Recovery | 事件恢復 | |
| Data Completeness | 資料完整度 | never 訊號信心 or any confidence wording |

The full list is on `Locale.dc.html`, ready to lift into `src/i18n/`. Two shipped
strings change: update `shell.watchlist` and `shell.alerts` in
`src/i18n/zh-TW.ts` when implementing.

**Type metric for `zh-TW`** — carried from v0.1.1 and extended to `.sec-k`:
micro-labels (`.lbl`, `.pt`, `.grp`, `.sec-k`) drop `text-transform: uppercase`
and `.12em` tracking and grow `8.5px → 9.5px`; table headers drop uppercase and
go to `9.5px` / `.02em`; body copy goes `1.6 → 1.75` line-height. Numerals stay
in IBM Plex Mono with `tabular-nums`, so every column aligns identically.

**No panel width, row height, border or padding differs between locales.** The
zh-TW artboards were produced from the English ones by string substitution
alone, which makes this checkable rather than asserted.

---

## 11. Backend data by page

Every route below reads a completed snapshot. No GET triggers an exchange
request.

| Page | Endpoints | Cadence |
|---|---|---|
| **Overview** — CURRENT MARKET | `GET /api/market/status`, `/api/market/breadth`, `/api/market/stress`, `/api/market/symbols` | 15m model tick, served 60s |
| **Overview** — EVENT RECOVERY | `GET /api/events/active`, `GET /api/events/:id/overview` | 60s poll; recompute on the model tick |
| **Market Structure** | `GET /api/market-structure`, `/api/market-structure/status` | OI 5m, funding 30s, liquidation stream live, taker on bar close |
| **Market Structure detail** | `GET /api/market-structure/:symbol` plus `open-interest`, `funding`, `liquidations`, `taker-flow` subresources | as above |
| **Rotation** | `GET|POST /api/events/:id/rotation`, `GET /api/events` for the selector | metrics 15m; `lastPrice`/`change24hPct` via WS 1s |
| **Market Map** — recovery | `GET /api/events/:id/map?sector=` | 60s, same model tick as rotation |
| **Market Map** — structure | `GET /api/market-structure` | as Market Structure |
| **Basis** | `GET /api/relative-value`, `/api/relative-value/:asset`; `GET /api/venues`, `/api/instruments` for capability | recomputed from cache |
| **Funding** | `GET /api/relative-value` (funding block); `/api/market-structure/:symbol/funding` for Binance history | funding 30s, history 30m |
| **Arbitrage** | `GET /api/arbitrage/CROSS_EXCHANGE|FUNDING|BASIS`, `GET /api/opportunities/status` | background recompute 1s from cache |
| **Opportunity detail** | `GET /api/opportunities` filtered by id; depth tiers from the same row | 1s |
| **Watchlist** | `GET|PUT /api/watchlist`; joins `/api/market/symbols`, `/api/market-structure`, `/api/events/:id/rotation` | on demand + the joined cadences |
| **Alerts** | `GET|POST /api/alerts/rules`, `PUT|DELETE /api/alerts/rules/:id`, `GET /api/alerts/events?status=&limit=`, `POST /api/alerts/events/:id/acknowledge` | evaluated per closed bar, per watchlist write, per scanner tick |
| **Venue Health** | `GET /api/venues/status`, `/api/venues/feeds`, `/api/venues/:venue/health`, `GET /api/data-quality`, `/api/data-quality/:venue` | continuous |
| **Operations** | `GET /api/system/operations`, `GET /api/system/health` | on request; process-local counters |
| **Symbol Detail** | `GET /api/market/symbols/:symbol`, `/api/market-structure/:symbol`, `GET /api/events/:id/symbols/:symbol`, `GET /api/relative-value/:asset` | per section |

Section gating on Symbol Detail: a section renders only when its source returns
data. `EVENT CONTEXT` is absent with no open event; `RELATIVE VALUE` is absent
when fewer than two venues list the asset. The header strip names which of the
five sections are present, so an absent section is a stated fact.

Alert rule types are exactly the seven the backend supports. The editor must
offer no others:

`MARKET_STRESS_EVENT_DETECTED` · `SYMBOL_CROSSES_EMA200` ·
`SYMBOL_RECOVERY_THRESHOLD` · `WATCHLIST_CONDITION` · `FUNDING_EXTREME` ·
`OI_REGIME_CHANGE` · `CROSS_EXCHANGE_OPPORTUNITY`

---

## 12. Visual invariants

These are the things a reimplementation is most likely to lose. Each one is a
release blocker.

1. **CURRENT MARKET and EVENT RECOVERY are never one surface.** Separate section
   bands, separate coloured rails, separate labels naming the basis of the
   numbers. CURRENT MARKET is first in both states; the section order never
   changes when an event opens or closes.
2. **`NO_ACTIVE_EVENT` is not loading.** Nothing animates, every label renders,
   absent values are em-dashes at `#3A424D`, and the status word is `MONITORING`.
3. **`ERROR` says `EVENT UNKNOWN`.** Never `EVENT NONE`.
4. **Market-structure states never use the up/down ramp** and are never ranked,
   scored or sorted into an implied order.
5. **`ACTIONABLE` is operational blue, never green.** Green would read as profit.
   `THEORETICAL` rows keep every number they could compute and name their
   blocking gate; they are never hidden.
6. **An unknown fee is `UNKNOWN`, and net edge is `—`.** Never `0.0000%`,
   however large the gross edge looks.
7. **`null` and `0` never render the same way**, in any cell, on any page.
8. **`Data Completeness`, never `Signal Confidence`**, and always beside
   `DATA_COMPLETENESS_ONLY`.
9. **EMA20 is `#9B7BE0`, EMA200 is `#E4EAF2`**, on every chart and in every
   legend.
10. **The structural low is the recovery anchor.** The wick low is drawn and
    labelled but never anchors recovery.
11. **Market Structure is a Rotation column, never a rank input**, and it is
    fenced by a left border to say so.
12. **Map modes never merge.** Recovery and Market Structure plot different
    quantities on different time bases and are selected, not combined.
13. **`UNSUPPORTED` gets an explicit ledger row** naming venue, capability and
    reason. Never a hidden row, never a blank one, never an error badge.
14. **Stale data stays on screen** with its real age, dimmed, with writes
    disabled. Never blanked, never re-marked fresh.
15. **Aggregates are over the filtered set**, and the footer says so.
16. **Every status carries a word as well as a colour.** Nothing depends on hue
    alone.
17. **No modal in a scanning loop.** Row click fills a panel or drawer; the table
    keeps its scroll position and selection.
18. **Sorting never re-sorts under a live tick.** Price updates mutate values in
    place; re-ranking happens on an explicit action or the next model tick.
19. **Both locales on every route, with no layout shift between them.**
20. **1440 and 1280 verified, with no horizontal overflow and no clipped cell.**

---

## 13. Release checklist

- [ ] `v0.4 design freeze intact` — the hash check in §0 passes.
- [ ] `design freeze intact` — the v0.1.1 check in `DESIGN_FREEZE_v0.1.1.md` §1
      still passes; no file under `design/v0.1.1/` is in the diff.
- [ ] All nine application states reachable and visually distinct.
- [ ] No `.sk` / `.sk2` element renders outside `INITIALIZING`.
- [ ] Overview useful with `event === null`; CURRENT MARKET fully populated.
- [ ] Section order identical in both Overview states.
- [ ] No market-structure state rendered in `--up-hi` or `--down-hi`.
- [ ] No `ACTIONABLE` badge rendered in green.
- [ ] No unknown fee rendered as a number; every one is `UNKNOWN` with net edge `—`.
- [ ] No `null` rendered as `0` anywhere; grep the build for `Signal Confidence`
      and confirm zero hits.
- [ ] Both locales on every route; zero layout shift; the two zh-TW strings
      updated in `src/i18n/zh-TW.ts`.
- [ ] 1440 and 1280 verified: no horizontal overflow, no clipped table cell.
- [ ] No backend file in the diff.
- [ ] Focus visible on the language selector and every filter control.

---

**V0.4 DESIGN FROZEN: YES**
