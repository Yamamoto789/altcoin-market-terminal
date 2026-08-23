# Frontend Completion Status

This append-only milestone ledger tracks the v0.4 full-terminal frontend implementation on
`feat/v0.4-full-terminal`. Completed milestone entries are historical records; corrections
are appended rather than rewriting prior results.

## Current Milestone

**Release audit complete — F1–F14**

## Implementation Checkpoint — 2026-08-24

- Claude Code design-only task completed and reported `V0.4 DESIGN FROZEN: YES`.
- Active branch: `feat/v0.4-full-terminal`, based on backend-complete commit `030604a`.
- Frozen source of truth: `design/v0.4/` and `handoff/UI_V0.4_IMPLEMENTATION.md`.
- v0.4 design hash verification: PASS.
- Completed required inspection of README, architecture, market-structure, venue, alert,
  backend-completion, backend-contract, UI-architecture, API-route, frontend data, routing,
  CSS, and i18n sources.
- Backend remains authoritative for calculations, classifications, fees, depth, slippage,
  data quality, and opportunity status.
- Protected Frozen V1, Primary OOS, Sensitivity, research definitions, v0.1.1 design, and
  v0.4 frozen design artifacts remain out of scope for edits.

## Milestones

| Milestone | Scope | Status |
|---|---|---|
| F1 | Data contracts / routing / shared polling | COMPLETE |
| F2 | Always-On Overview | COMPLETE |
| F3 | Market Structure | COMPLETE |
| F4 | Event History + Rotation + Market Map integration | COMPLETE |
| F5 | Basis / Relative Value | COMPLETE |
| F6 | Funding Comparison | COMPLETE |
| F7 | Arbitrage Scanner + opportunity detail + depth/slippage | COMPLETE |
| F8 | Watchlist + Alerts | COMPLETE |
| F9 | Venue Health + Operations | COMPLETE |
| F10 | Unified Symbol Detail | COMPLETE |
| F11 | Complete EN / zh-TW coverage | COMPLETE |
| F12 | State handling + 1440/1280 visual polish | COMPLETE |
| F13 | Live backend integration QA | COMPLETE |
| F14 | Documentation + final audit | COMPLETE |

## Verification Policy

After every milestone:

1. Run targeted deterministic tests and relevant type/lint/build checks.
2. Inspect the milestone diff and confirm protected paths are untouched.
3. Append verification evidence here and update the milestone table.
4. Create one coherent local commit.

Primary OOS and Sensitivity are never run as part of this work.

## Completed

### 2026-08-24 — F1: Data contracts / routing / shared polling

- Added typed frontend contracts for always-on market data, market structure,
  relative value, opportunities, alerts, venue health, data quality, and operations.
- Extended the single repository seam with cached backend reads and alert mutations;
  page components still contain no raw fetch calls.
- Added shared polling that retains the last completed snapshot during refresh/error
  and reports unsupported repository capabilities explicitly.
- Added the complete frozen v0.4 route map and four-group navigation, including
  contextual opportunity detail and event archive routes.
- Added cached venue-health polling to the shell Venues cell.
- Updated the two approved zh-TW navigation supersessions: 自選清單 and 警報.
- Targeted verification: `npm run typecheck`, `npm run lint`,
  `npm run test:frontend-state`, and `npm run build` — PASS.
- Diff audit: no backend, research, handoff, or frozen design file changed.

### 2026-08-24 — F2: Always-On Overview

- Connected the healthy no-event Overview to cached market status, breadth, symbol,
  and stress resources through shared 60-second polling.
- Replaced event-relative placeholder figures with live current-market return
  distributions, EMA structure, stress breadth/conditions, and strongest/weakest
  current-market tables while keeping Event Recovery explicitly inactive.
- Preserved null display, computed-universe disclosure, and no-event semantics.
- Targeted verification: typecheck, lint, market-state contract, frontend-state
  contract, and production build — PASS.
- Diff audit: frontend page and ledger only; protected paths untouched.

### 2026-08-24 — F3: Market Structure

- Added the cached Market Structure page with backend state distribution, URL-driven
  search/state/selection, the 13-column explanatory table, and a non-modal evidence panel.
- Rendered backend reason codes, OI/funding/liquidation/taker fields, liquidation
  coverage, stale/missing fields, and Data Completeness with its required meaning.
- Added frozen-design market-structure, opportunity, and quality badge treatments;
  no state score, rank input, or up/down colour semantics were introduced.
- Targeted verification: typecheck, lint, deterministic market-structure state/API
  tests, and production build — PASS.
- Diff audit: no backend, research, handoff, or frozen design file changed.

### 2026-08-24 — F4: Event History + Rotation + Market Map integration

- Added the durable event archive with backend event metadata and direct actions to
  reopen an event in Rotation or Market Map.
- Made `?event=` authoritative on Rotation and recovery Map, including closed events
  when there is no live active event; filters and selections remain URL-shareable.
- Added the `?mode=market-structure` Map mode using backend price/OI observations,
  categorical state colours, state breakdown, and a direct evidence-panel action.
- Kept Event Recovery explicitly inactive when no selected event exists and kept
  Market Structure independent of the event-recovery model.
- Targeted verification: typecheck, lint, frontend-state contract,
  market-structure state/API contract, and production build — PASS.
- Diff audit: frontend pages, route registration, and ledger only; protected paths untouched.

### 2026-08-24 — F5: Basis / Relative Value

- Added the 15-plus-column perpetual relative-value table with separate leg and
  comparison inputs, backend executable direction, funding fields, quote ages,
  quality status, and the explicit executable-input caveat.
- Added six-cell coverage disclosure and URL-persistent pair-type controls.
- Represented unsupported Spot/Perp and Dated Future/Perp modes with a factual
  capability ledger and zero rows; no synthetic comparisons were introduced.
- Adapted the repository response at its single boundary because the completed
  relative-value endpoints return raw cached snapshots rather than `Snapshot<T>`.
- Targeted verification: typecheck, lint, deterministic relative-value API/math
  contract, and production build — PASS.
- Diff audit: frontend repository/page/route and ledger only; protected paths untouched.

### 2026-08-24 — F6: Funding Comparison

- Added the 11-column backend pair matrix across Binance, OKX, Bybit, and
  Hyperliquid, preserving missing venue observations as em dashes rather than zero.
- Bound `?asset=` to the 452px per-venue detail panel with market, raw rate,
  backend annualised rate, actual interval, next funding time, and freshness.
- Displayed backend B-minus-A and annualised differential fields without deriving
  a new ranking or expected-return measure in the browser.
- Added the funding-window mismatch caveat and explicit comparison-only semantics.
- Targeted verification: typecheck, lint, deterministic relative-value contract,
  and production build — PASS.
- Diff audit: frontend type/page/route and ledger only; protected paths untouched.

### 2026-08-24 — F7: Arbitrage Scanner + opportunity detail

- Replaced the legacy design specimen with the live cached opportunity scanner for
  Cross Exchange, Funding, and Basis, preserving backend ordering and classification.
- Added the 16-column opportunity table, URL-persistent actionable/notional controls,
  classification counts, six-gate vocabulary, blocker histogram, and fee-source strip.
- Added contextual opportunity detail with the backend six-tier depth/slippage ladder,
  selected decision notional, edge waterfall, fee sources, and complete risk flags.
- Kept `ACTIONABLE` operational-blue and explicitly defined it as satisfied input/cost
  conditions rather than a profit prediction or trade recommendation.
- Targeted verification: typecheck, lint, deterministic depth/fees/classification/API
  opportunity contract, and production build — PASS.
- Diff audit: frontend data/page/route and ledger only; protected paths untouched.

### 2026-08-24 — F8: Watchlist + Alerts

- Rebuilt Watchlist as an always-on join of cached current-market and
  market-structure rows, adding event recovery only when an event is available.
- Kept all twelve frozen columns explicit and rendered missing event/venue fields
  as unavailable rather than zero; add/remove continues through the repository seam.
- Added alert rule and event workspaces for exactly the seven backend-supported rule
  types, including create, enable/disable, delete confirmation, filtered event views,
  and acknowledgement.
- Kept rule payloads visible, URL views shareable, and alert semantics read-only with
  respect to trade execution.
- Targeted verification: typecheck, lint, deterministic alert CRUD/crossing/watchlist
  and acknowledgement contract, frontend-state contract, and production build — PASS.
- Diff audit: frontend pages/routes and ledger only; protected paths untouched.

### 2026-08-24 — F9: Venue Health + Operations

- Added Venue Health with live cached connection cards, instrument counts, failure
  counts, nine-capability matrix, data-quality coverage, and historical limitations.
- Added Operations with process uptime/memory/shutdown state, collection and scanner
  telemetry, request/circuit rows, storage maintenance, and security semantics.
- Adapted raw data-quality and operations responses into retained snapshot results at
  the repository boundary; GET polling remains cached and never triggers venue calls.
- Preserved explicit `SUPPORTED`, `UNSUPPORTED`, `MISSING`, null/zero, and
  `FUTURE_TIMESTAMP` semantics.
- Targeted verification: typecheck, lint, deterministic venue normalization,
  data-quality/future-clock contract, observability/redaction contract, and build — PASS.
- Diff audit: frontend data/pages/routes and ledger only; protected paths untouched.

### 2026-08-24 — F10: Unified Symbol Detail

- Upgraded Symbol Detail to poll and disclose five independently gated regions:
  Price/Recovery, Market Structure, Positioning, Event Context, and Relative Value.
- Kept current-market detail usable without an active event, with Event Context
  explicitly absent rather than replacing current metrics with a no-event placeholder.
- Preserved the full event chart/recovery analytics when an event is present and added
  backend structure evidence, positioning, cross-venue comparison, and opportunity links.
- Omitted Relative Value when fewer than two venue feeds produce a comparison and kept
  each section's presence visible in the header strip.
- Targeted verification: typecheck, lint, deterministic current-market,
  market-structure, relative-value and opportunity contracts, and build — PASS.
- Diff audit: unified frontend symbol page and ledger only; protected paths untouched.

### 2026-08-24 — F11: Complete EN / zh-TW coverage

- Added one display-only enum translation map for market-structure states,
  classifications, quality/freshness, lifecycle states, and all seven alert types.
- Applied locale-aware display labels to structure tables/maps, unified symbol
  sections, Watchlist, Event History, and operational scanner status.
- Extended primitive literal translation so enum badges across the new workspaces
  localise automatically while wire values and URL parameters remain unchanged.
- Preserved the frozen non-translated set: tickers, venue names, reason codes, risk
  flags, technical abbreviations, interval codes, and contract types.
- Targeted verification: typecheck, lint, frontend locale/state contract, and
  production build — PASS.
- Diff audit: frontend i18n/display consumers and ledger only; protected paths untouched.

### 2026-08-24 — F12: State handling + 1440/1280 visual polish

- Added the shared `INITIALIZING | HEALTHY | PARTIAL_DATA | STALE | EMPTY |
  ERROR | UNSUPPORTED` presentation-state derivation while retaining prior snapshots.
- Corrected widest-table sizing to the frozen 1262px contract: it fits the 1264px
  content area at 1440 and scrolls only inside its container at 1280.
- Fixed Unified Symbol Detail so a symbol outside the active-event sample falls back
  to current-market data instead of remaining behind an event error/loading state.
- Browser QA at 1280×800 covered all thirteen product/context routes with no page-level
  horizontal overflow or unhandled alert; 1440×900 Overview, Arbitrage, and Symbol
  Detail were visually inspected against the frozen terminal hierarchy.
- Targeted verification: typecheck, lint, frontend-state contract, production build,
  DOM overflow metrics, and rendered screenshots — PASS.
- Diff audit: shared frontend state, responsive CSS, symbol fallback, and ledger only;
  protected paths untouched.

### 2026-08-24 — F13: Live backend integration QA

- Started the full API and web application with `VITE_DATA_SOURCE=live` and verified
  the health endpoint was ready with all four venues connected and scanner running.
- Confirmed a fresh 523/523 current-market universe, 100/100 market-structure sample,
  six of six relative-value pairs, four perpetual feeds, and `GOOD` data quality with
  all 28 tracked fields available; no collection request error was reported.
- Verified all thirteen product/context routes at 1440px against the live backend,
  plus a live `0GUSDT` current-market detail with optional event, structure,
  positioning, and relative-value regions correctly absent rather than fabricated.
- Ran public-data relative-value and opportunity smoke checks: both passed; all six
  relative pairs computed and all six cross-exchange candidates remained factual
  `THEORETICAL` entries while fees were unconfigured.
- Browser console inspection found no frontend error output, and DOM measurements
  found no page-level horizontal overflow on the live route set.
- Targeted verification: live API resource checks, live rendered route QA,
  `npm run smoke:relative-value`, and `npm run smoke:opportunities` — PASS.
- Diff audit: ledger evidence only; protected paths untouched.

### 2026-08-24 — F14: Documentation + final audit

- Updated English and Traditional Chinese README screen documentation to cover
  the complete v0.4 route groups, contextual detail routes, cached-snapshot read
  boundary, state semantics, live startup command, and completion-ledger link.
- Preserved the public-data/no-execution limitations and the Frozen V1
  `FAILED_TO_REPLICATE` result without retuning, rerunning, or rewriting it.
- Full release gate: `npm run verify` — PASS, including frontend/backend
  typechecks, lint, deterministic test matrix, security/deployment/completion
  audits, and production build. Primary OOS and Sensitivity were not run.
- Frozen design checks: v0.4 `v0.4 design freeze intact`; retained v0.1.1
  `design freeze intact`; no v0.4 artifact changed after freeze commit `3302673`.
- Final protected-path audit from backend-complete base `030604a`: no diff under
  `server/`, `research/`, `scripts/`, `design/v0.1.1/`, the v0.1.1 handoff, or
  package/config files. The release diff is limited to approved v0.4 design and
  handoff artifacts, frontend source, README files, `.gitignore`, and this ledger.
- Browser-driven visual QA materially informed the 1262px table containment and
  current-market Symbol Detail fallback completed in F12.

## Blockers

- None.
