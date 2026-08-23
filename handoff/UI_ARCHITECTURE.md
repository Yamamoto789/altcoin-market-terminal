# UI Architecture — Altcoin Rotation Intelligence

Companion to the design canvas. Everything here is decided; the React build
should not re-litigate it.

---

## 1. Information architecture

The product answers four questions in a fixed order. Navigation follows that order,
not a feature list.

```
Which market are we in?        →  Overview        (universe level)
Who is strongest, and why?     →  Rotation        (cross-section, ranked)
What does this one look like?  →  Symbol Detail   (single instrument)
Where does everything sit?     →  Market Map      (cross-section, spatial)
```

Nav rail, three groups:

| Group | Item | Phase 1 | Notes |
|---|---|---|---|
| Event Analytics | Overview | ✅ | universe state, breadth, distributions |
| | Rotation | ✅ | primary screen |
| | Market Map | ✅ | recovery × alpha scatter |
| Alpha Engines | Relative Value | Q4 | nav + contract reserved |
| | Arbitrage | Q4 | nav + contract reserved, layout designed |
| Workspace | Watchlist | ✅ (empty state) | |
| | Alerts | Q4 | |

**Symbol Detail is not a nav item.** It is reached from a row, a bubble, or a
watchlist entry, and `Esc` returns to where you came from. The scanning loop
(scan → spot → inspect → next) happens in Rotation's split panel; the full
detail page is the deep dive, not the default.

### The five axes

Crash · Recovery · Relative Alpha · Trend · Flow are rendered as five separate
groups everywhere they appear. `rotationRank` exists **only** to order a table.
There is no composite quality score, and the UI must never present the rank as one.

---

## 2. Routes

```
/                                    → redirect to /overview
/overview                            OverviewPage
/rotation                            RotationPage
/rotation?symbol=ACEUSDT             RotationPage, split panel open (URL-driven)
/symbol/:symbol                      SymbolDetailPage
/map                                 MarketMapPage
/relative-value                      ComingSoonPage (module="relative-value")
/arbitrage                           ArbitragePage  → default tab cross-exchange
/arbitrage/:tab                      tab ∈ cross-exchange | funding | basis
/watchlist                           WatchlistPage
/events                              EventArchivePage
```

Query params that must round-trip through the URL (shareable screens):

```
?event=EVT-2608-21A   active event, defaults to the live one
?sector=AI            All | L1 | L2 | Meme | DeFi | AI | Gaming | Other
?quick=LEADERS        QuickFilter
?sort=recoveryPct     SortKey
?dir=desc             asc | desc
?q=ACE                symbol search
?symbol=ACEUSDT       split-panel selection
```

---

## 3. Component tree

```
<AppShell>
  <TopBar>                       brand · module title · event selector · regime chip
                                 · feed status · UTC clock
  <NavRail>                      grouped nav · chart legend / saved screens / venue list
  <Outlet/>                      the route
  <StatusBar>                    event id · interval · row count · last calc · keyboard hints

OverviewPage
  <EventHeader>                  title · regime chip · 6 stat cells
  <RegimeTrack>                  6 phases, current highlighted
  <BreadthPanel>                 6 <BreadthRow> (label · % · bar · count · Δ1h)
  <DistributionPanel kind="recovery">   <Histogram> + median marker
  <DistributionPanel kind="crash">      <Histogram> + median marker
  <BreadthTimeline>              3 series, phase shading, now marker
  <RotationExtremes>             absorbing bid / losing bid, 6 each
  <SectorMatrix>                 7 <SectorRow> (recovery bar · EMA200 bar · alpha · trend)
  <EventPhaseLog>                newest first

RotationPage
  <FilterBar>                    sticky
    <SymbolSearch>  <SectorChips>  <FilterSelect ×4>  <ColumnPicker>
    <QuickFilterChips>           8 chips with live counts
    <SortIndicator>
  <SplitView>
    <RankingTable>               sticky header, 16 columns, click-to-sort
      <RankingRow>               <StateBadge> ×3, <TakerBar>
      <TableFooterStrip>         aggregates over the FILTERED set
    <SymbolInspector>            right panel, 400px
      <InspectorHeader>          symbol · price · 24h · state · ranks
      <RecoveryPathBar>          25/50/80/100 ticks with T-times
      <MetricGroup> ×4           Crash · Recovery · Relative Alpha · Flow/Trend
      <RelativeStrengthMini>     4 curves, normalised at 100
      <InspectorActions>         open detail · watchlist · compare

SymbolDetailPage
  <SymbolHeader>                 symbol · price · 6 stat cells · state badges · actions
  <ChartColumn>
    <PriceChart>                 candles · EMA20 purple · EMA200 white
      <RecoveryLevelLines>       R25 R50 R80 R100 + structural low + wick low
      <EventMarkers>             numbered, lane-packed, never overlapping
      <PriceAxis> <TimeAxis> <CurrentPriceTag>
    <VolumePanel>                coloured by direction, 30d baseline line
    <MarkerLegend>               numbered list: label · time · price
    <RelativeStrengthChart>      symbol vs BTC vs ETH vs sector median
    <RecoveryPathChart>          milestone list + recovery-%-vs-hours curve
  <MetricsColumn>
    <StructureLevels>            9 rows: level · price · distance from last
    <MetricGroup> ×4

MarketMapPage
  <MapControls>                  colour-by · sector chips
  <BubbleScatter>                x recovery percentile · y alpha · size notional
    <QuadrantFills> <QuadrantLabels> <Bubble>
  <QuadrantBreakdown>            2×2, spatially matching the plot
  <SelectedSymbolCard>
  <EmaStateLegend>

ArbitragePage
  <ModuleHeader>                 PLANNED badge · 4 stat cells
  <SubTabs>                      cross-exchange | funding | basis
  <LayoutPreview>                hatched, "SAMPLE STRUCTURE — NOT LIVE DATA"
  <BackendContractPanel>         field · type · description
  <ModuleRoadmap>                6 modules with required feeds

shared
  <StateBadge kind="crash|recovery|ema|regime">
  <MetricGroup> <MetricRow>
  <Histogram> <Sparkline> <MiniBar>
  <FilterChip> <FilterSelect>
  <SkeletonRow> <EmptyState> <ErrorBanner> <StaleRibbon> <CoverageWarning>
```

---

## 4. Interaction rules

- **Never a modal in the scanning loop.** Row click fills the split panel; the
  ranking table stays on screen and keeps its scroll position.
- **Sorting never re-sorts under a live tick.** Push updates mutate values in
  place; re-ranking happens only on an explicit user action or the next scheduled
  recompute, and the row that is selected stays selected.
- **Sticky everything**: table header, filter bar, top bar, status bar.
- **Keyboard**: `J`/`K` move the selection, `↵` opens Symbol Detail, `Esc` returns,
  `W` toggles watchlist, `/` focuses search, `S` cycles sort, `R`/`M` jump to
  Rotation / Market Map.
- **Column customization** persists per user; column order and visibility are
  local state, not server state.
- **Tooltips on hover** for every column header — the definition of `Alpha Z` or
  `Path efficiency` must never require leaving the table.

## 5. State behaviour

| State | Rule |
|---|---|
| Loading | Chrome, columns and filters paint immediately. Only cells are skeletons. Show determinate progress (`187 / 284`) — this is a computation, not a spinner. |
| Empty (no match) | Name the constraint that emptied the set and offer the single relaxation that refills it, with the resulting count. |
| Empty (watchlist) | Seed from the current event's leaders instead of explaining the feature. |
| Error (feed down) | Keep the last complete snapshot on screen, dim it, mark it `STALE` with its age, show the reconnect countdown. Sorting and filtering stay live on the frozen snapshot; writes are disabled. **Never blank the table.** |
| Empty (no event) | State the detection threshold and the current value, and offer the event archive. Recovery/alpha/rank are undefined, not zero. |
| Partial | Per-symbol failures never fail the page. Excluded symbols render as `—` rows with a reason; percentiles rank against the computed set only, and the count is disclosed. |

## 6. Responsive

Desktop-first: 1440 / 1600 / 1920 / 2560.

- ≥1920 — full column set, split panel 400px.
- 1600 — baseline (what the canvas is drawn at, 1680).
- 1440 — split panel becomes an overlay drawer; drop `Sector RS` and `Vol Z` from
  the default column set.
- <1280 — table switches to a two-line row (symbol + state on line 1, metrics on
  line 2). Not a target, but must not break.

## 7. Stack

React 18 · TypeScript · Vite · Tailwind (tokens from the design system sheet mapped
into `theme.extend`) · shadcn/ui for menus, popovers, tooltips, dropdowns only —
**not** for the table, which is a purpose-built virtualised grid · Lightweight Charts
for the candlestick chart · Recharts for the histograms, breadth timeline, relative
strength and recovery path.

Fonts: IBM Plex Sans + IBM Plex Mono, self-hosted. `font-variant-numeric: tabular-nums`
on every numeric element.
