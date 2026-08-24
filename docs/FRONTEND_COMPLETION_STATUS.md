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

## CLAUDE DESIGN QA REMEDIATION

### Issues received and verified

- Received and checked all 22 findings from the final read-only design QA against
  `design/v0.4/`, `handoff/UI_V0.4_IMPLEMENTATION.md`, and the running frontend.
- Verified 2 BLOCKER, 6 HIGH, 9 MEDIUM, and 5 LOW findings. No finding was treated
  as a generic redesign request, and no backend or research-semantic change was made.
- Fixed both BLOCKER findings, all 6 HIGH findings, all 9 MEDIUM findings, and 4
  low-risk LOW findings.
- Rejected findings: none. LOW finding 22 was intentionally deferred: the no-event
  PRICE / RECOVERY region contains an honest current-market summary, while adding
  or implying an event-relative chart without an event would raise semantic and
  regression risk beyond this conformance pass.

### Conformance fixes

- Restored `.cls-act` / `.cls-theo`, the 3px classification rails, theoretical
  hatch treatment, and the explicit no-profit-guarantee language.
- Restored the Overview 456px / flex / 352px CURRENT MARKET row, made CURRENT
  MARKET permanent in both event states, and appended EVENT RECOVERY in stable order.
- Restored frozen table widths and 1280 column reduction / merged-field behavior for
  Market Structure, Rotation, Basis, Funding, Arbitrage, Opportunity Detail, Watchlist,
  and Venue Health.
- Added the frozen 30px section bands and 3px region rails on Overview, Market Map,
  and Symbol Detail; restored the 396px absolute Rotation inspector overlay.
- Replaced Venue Health and Operations raw-primary JSON with structured diagnostic
  and metric anatomy. Unpublished fields remain `UNKNOWN` or `UNAVAILABLE`.
- Restored the frozen Basis LEG A / LEG B bid/ask anatomy, Opportunity Detail's six
  execution-quality checks and honest book-snapshot unavailability, terminal Watchlist
  empty state, Symbol Detail not-found state, Market Map quadrant labels, frozen zh-TW
  display values, and `套利機會` navigation label.
- Restored `.q-fresh` to `#3EB88C` and separated `.q-missing` from `.q-unsup`; also
  added the Noto Sans TC fallback, single-line Rotation headers, and frozen Alerts
  Last Trigger / Events semantics.

### Browser QA results

- Live backend (`NO_ACTIVE_EVENT`, real null-data behavior): Overview, Market
  Structure, Rotation, Market Map, Basis, Funding, Arbitrage, Opportunity Detail,
  Watchlist, Alerts, Venue Health, Operations, valid Symbol Detail, and not-found
  Symbol Detail — PASS.
- Deterministic mock (`ACTIVE_EVENT`): CURRENT MARKET followed by EVENT RECOVERY,
  full Rotation table plus inspector interaction, and Market Structure map quadrant
  semantics — PASS.
- Classification QA backend with explicit zero-fee environment overrides: 2
  ACTIONABLE and 4 THEORETICAL rows were simultaneously present in the actual DOM;
  badge colours, hatch, and both 3px rails were visibly distinct — PASS. This was
  test configuration only and did not modify product or research data.
- 1440px English sweep and 1280px Traditional Chinese sweep: no page-level horizontal
  overflow, no clipped visible table header, no indefinite skeleton, and no current
  browser console error — PASS.
- Overview geometry measured in the 1280 DOM: 456px / 284px flexible remainder /
  352px, with every EMA Structure label reachable — PASS.
- Null versus zero, unknown fees, net-edge nulls, measured zero, unsupported
  capabilities, and no-fabricated-depth behavior remained intact — PASS.

### Verification and design hashes

- `npm run verify` — PASS. The release gate completed all deterministic frontend,
  backend, data-quality, network, security, completion, and production-build checks.
  Primary OOS and Sensitivity were not run.
- v0.4 verifier — `v0.4 design freeze intact`; spec hash
  `d4a2b2b857e69bc92981132fa6d776f642b85e127c7ec5dbbd44f9e68469dd00`.
- v0.1.1 verifier — `design freeze intact`; spec hash
  `89f338e8b01cc205c489f3f50b6ffcf428081139f8a42b897bbb3c81a894e3fc`.
- Protected-path audit: no diff under `design/v0.4/`, `design/v0.1.1/`, `research/`,
  `server/research/`, or `research/specs/frozen-v1.json`.

## FINAL RE-QA REMEDIATION

### Release blocker and root cause

- Received the final Claude design re-QA with one release blocker and the remaining
  responsive, table, locale, and diagnostic conformance findings. Each finding was
  checked against the frozen artboards, `handoff/UI_V0.4_IMPLEMENTATION.md`, and the
  current implementation before editing.
- The runaway request loop was confirmed in the shared data abstraction: `useAsync`
  treated the `run` callback's JavaScript identity as request identity, while many
  polling pages correctly expressed semantic identity in a key but supplied an inline
  closure. A fetch state update therefore created a new closure and restarted the
  effect immediately.
- `useAsync` now stores the latest callback separately and restarts only for the
  semantic request key, explicit reload nonce, or enabled state. The same-render
  callback is installed before the request effect, so symbol, opportunity kind,
  event, alert view, and other real parameter changes use current values without a
  stale closure. The existing single interval remains the only polling scheduler.

### Deterministic polling tests

- Added `npm run test:polling` to the standard `npm run verify` gate. It mounts a
  component that intentionally passes an inline callback and verifies: same-key
  rerenders make no request; cadence makes one refresh; a semantic key change refreshes
  immediately with current parameters; disabled mode makes no request; unmount clears
  the timer; and error / not-found rerenders do not form a feedback loop.
- Extended frontend conformance checks for measured zero versus null, 28px headers,
  zh-TW table-header typography, Market Structure compact-column order, Overview
  `vs EMA20` reduction, frozen colgroups, Basis/Funding display anatomy, origin widths,
  and Symbol Detail translations.

### Request-count browser verification

- Counts below are clean-route totals over 8.2 seconds through a local counting proxy
  in front of the live Vite/API pair. They include React StrictMode's two initial reads
  and shared shell health/event/venue/watchlist reads, so totals are intentionally
  higher than each page hook's isolated cadence.
- Valid Symbol Detail: 24 total; current symbol 2, structure symbol 2, relative-value
  asset 2, cross-exchange scanner 9, and shared shell reads 9.
- Not-found Symbol Detail: 24 total; each not-found symbol/structure/relative endpoint
  was called exactly 2 times at initial load, scanner cadence was 9, and there was no
  repeated 404 feedback loop.
- Venue Health: 15 total; venue status 4, data quality 2, operations 2, shared reads 7.
  Arbitrage: 21 total; cross-exchange scanner 9, status 3, shared reads 9.
- Basis 11; Funding 11; Watchlist 13; Alerts 13; Operations 11; Market Structure Map
  11; Rotation 9; Opportunity Detail 18; Event Archive 8; Overview 17; Market Structure
  11. No route produced hundreds of requests per second.

### Remaining visual findings fixed

- Overview CURRENT MARKET EXTREMES now uses the frozen eight-field anatomy, drops
  `vs EMA20` at 1280, and contains the remaining compact row inside its own reachable
  table scroll region without page-level overflow; 1440 retains the complete column set.
- Market Structure's 1280 `Liquidations` column now occupies slot 7, directly after
  Taker Imbalance and before the fenced State column. All table headers localise in
  zh-TW; computed browser styles are 9.5px, approximately `.02em`, and no uppercase
  transformation. Shared table header height is 28px.
- Basis shows `PERP`, keeps execution venues in the LEG A / LEG B context, and renders
  only the signed backend executable directional percentage in its percentage column.
  Funding uses the frozen short venue-pair display (`HL`, `BIN`) with the full pair in
  title detail and keeps the published 1280 timing merge.
- Arbitrage Markets now displays market-type pairs (`PERP·PERP`) instead of repeating
  venue identity. Classification calculations and styling were not changed.
- Venue Health uses the frozen 130px Origin width and readable sanitized hosts, and
  presents historical coverage as labelled rows with human-readable UTC timestamps.
  Operations now has explicit transport widths and readable origins. No credential,
  path query, or raw camelCase timestamp is exposed as primary UI.
- Watchlist and both Alerts tables now carry their frozen per-column width contracts.
  Symbol Detail's remaining static CURRENT MARKET, BACKEND FIELDS, watch action,
  Funding, Taker, liquidation-coverage, CURRENT, and alert strings use locale keys.

### Final browser and verification results

- Live backend: 1440 English and 1280 Traditional Chinese sweeps covered Overview,
  Market Structure, Rotation, Market Map, Basis, Funding, Arbitrage, Opportunity Detail,
  Watchlist, Alerts, Venue Health, Operations, valid Symbol Detail, and not-found Symbol
  Detail. Every route had zero page-level horizontal overflow, zero lingering skeletons,
  and zero browser console errors.
- Deterministic ACTIVE_EVENT fixture: CURRENT MARKET remained first and EVENT RECOVERY
  followed it. Classification-only QA configuration with zero-fee environment overrides
  showed 3 ACTIONABLE and 3 THEORETICAL rows simultaneously; `.cls-act`, `.cls-theo`,
  hatch, rails, and the no-profit-guarantee language remained distinct. No product or
  research data was modified.
- `npm run verify` — PASS. v0.4 verifier — `v0.4 design freeze intact`. v0.1.1 verifier
  — `design freeze intact`. No diff exists under either frozen design tree, research,
  `server/research/`, or `research/specs/frozen-v1.json`.
- Frozen V1 changed: NO. Primary OOS rerun: NO. Sensitivity rerun: NO. Backend financial
  semantics changed: NO. Release preparation performed: NO.

## FINAL RELEASE-GATE REMEDIATION

### HIGH-1 — Overview Extremes

- Verified the release-gate root cause against the frozen Overview artboards and handoff:
  Latest Stress Candidate and Current Market Extremes incorrectly shared one constrained
  row, leaving neither Extremes table its intended half of the full content width.
- Restored the frozen Current Market composition: cross-sectional distribution / stress
  breadth / stress conditions, EMA structure / volume / taker flow, then a dedicated
  full-width two-panel Extremes row. No additional 1280 column drop was introduced.
- The eight frozen columns use proportional fixed-layout columns. At 1440 each table is
  approximately 625px; at 1280 each is 545–546px. Browser DOM checks found no table or
  wrapper overflow and no clipped header or value in EN or zh-TW.
- Both live `NO_ACTIVE_EVENT` and deterministic `ACTIVE_EVENT` passed. Active-event order
  remains Current Market followed by Event Recovery; EMA Structure, Latest Stress
  Candidate, section bands, and 3px region rails remain present.

### HIGH-2 — zh-TW presentation audit

- Moved the reported hard-coded presentation strings into the existing display/i18n
  boundary across Overview, Market Structure, Rotation, Market Map, and Operations.
  This includes the Current Market panels, event header/path and breadth display,
  state/completeness labels, Rotation inspector/filter language, Market Map quadrant
  labels and glosses, and Operations process labels.
- Sector display labels now render `Meme`, `DeFi`, `Gaming`, and `Other` as frozen zh-TW
  display strings while their backend values remain unchanged. Canonical market symbols,
  venues, EMA20/EMA200, OI, VWAP, UTC, and wire enums were not rewritten.
- A rendered zh-TW sweep of the five primary routes found none of the reported English
  presentation leaks. Basis, Funding, Arbitrage, Watchlist, Alerts, Venue Health, and
  Symbol Detail received short regression coverage without redesigning working content.

### Funding compact Next Funding

- Next Funding now renders one compact UTC time when the legs agree and a middle-dot pair
  when they differ. Full two-leg timing remains in `title` and `aria-label`.
- At 1280 the frozen Interval merge stays in the same cell as a compact second line; the
  nine visible columns scale by the frozen width proportions. Next Funding and Quality
  are fully visible with zero internal or page-level horizontal overflow.

### Accepted non-blocking behavior

- Alerts at 1280 retains 91px of reachable internal table scrolling. This is accepted:
  frozen §9 defines no Alerts reduction, so no new column-drop design was invented.

### Polling, testing, and browser QA

- Polling architecture and intervals were not changed. `npm run test:polling` passed its
  semantic-key, cadence, disabled, unmount, error, and not-found regression checks; the
  browser sweep showed stable completed states with no runaway request activity.
- `npm run verify` — PASS, including typecheck, lint, frontend state, polling, financial
  semantics, data quality, API/security/completion checks, and production build.
- Browser QA — PASS at 1440 EN, 1280 EN, 1440 zh-TW, and 1280 zh-TW on Overview, Market
  Structure, Rotation, Market Map, Operations, and Funding. Short regression coverage on
  Arbitrage, Venue Health, and Symbol Detail also passed. No page overflow, required-cell
  clipping, indefinite skeleton, or browser console error was found.
- Null versus zero, unknown fees, THEORETICAL versus ACTIONABLE, descriptive Market
  Structure, explicit UNSUPPORTED states, and no-fabricated-data behavior remain intact.
  Shared negative financial display now consistently uses the frozen Unicode minus.

### Design hashes and research protection

- v0.4 — `v0.4 design freeze intact`; spec hash
  `d4a2b2b857e69bc92981132fa6d776f642b85e127c7ec5dbbd44f9e68469dd00`;
  all 23 declared artifact hashes verified.
- v0.1.1 — `design freeze intact`; spec hash
  `89f338e8b01cc205c489f3f50b6ffcf428081139f8a42b897bbb3c81a894e3fc`;
  all 10 declared artifact hashes verified.
- No diff exists under `design/v0.4/`, `design/v0.1.1/`, `research/`,
  `server/research/`, or `research/specs/frozen-v1.json`. Frozen V1 changed: NO.
  Primary OOS rerun: NO. Sensitivity rerun: NO. Release preparation performed: NO.

## MARKET STRUCTURE DETAIL-MODE RELEASE-GATE FIX

- Prior behavior reused the normal Market Structure table while the evidence panel was
  open: 13 visible columns at 1440 and 10 at 1280, producing approximately 421px and
  373px of internal horizontal scrolling respectively.
- Restored the frozen detail contract as a separate table composition: 9 columns at 1440
  using the authoritative 730px widths, and 7 columns at 1280 by dropping only `Fund Δ`
  and `Taker Imb`. Normal mode remains unchanged at 13 columns / 10 columns, including
  the compact 1280 `Liquidations` column.
- Browser DOM QA passed for normal and detail modes at 1440 EN, 1280 EN, 1440 zh-TW,
  and 1280 zh-TW. Detail internal scrolling and page overflow were both 0; required
  values were not clipped; State, Completeness, and Freshness remained visible; zh-TW
  retained its 9.5px header typography; and the evidence panel opened and closed normally.
- `npm run verify` — PASS. v0.4 verifier — `v0.4 design freeze intact`. v0.1.1
  verifier — `design freeze intact`.
- No protected design or research path changed. Frozen V1 changed: NO. Primary OOS
  rerun: NO. Sensitivity rerun: NO. Release preparation performed: NO.

## v0.4.0 Release Readiness — 2026-08-25

- Backend M1–M20: COMPLETE.
- Frontend F1–F14: COMPLETE.
- Final design QA: COMPLETE.
- Final Market Structure detail-mode QA: PASS.
- Release blockers: 0.
- High-severity findings: 0.
- Target release: `v0.4.0`.
