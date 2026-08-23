# Frontend Completion Status

This append-only milestone ledger tracks the v0.4 full-terminal frontend implementation on
`feat/v0.4-full-terminal`. Completed milestone entries are historical records; corrections
are appended rather than rewriting prior results.

## Current Milestone

**F1 — Data contracts / routing / shared polling**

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
| F1 | Data contracts / routing / shared polling | IN PROGRESS |
| F2 | Always-On Overview | PENDING |
| F3 | Market Structure | PENDING |
| F4 | Event History + Rotation + Market Map integration | PENDING |
| F5 | Basis / Relative Value | PENDING |
| F6 | Funding Comparison | PENDING |
| F7 | Arbitrage Scanner + opportunity detail + depth/slippage | PENDING |
| F8 | Watchlist + Alerts | PENDING |
| F9 | Venue Health + Operations | PENDING |
| F10 | Unified Symbol Detail | PENDING |
| F11 | Complete EN / zh-TW coverage | PENDING |
| F12 | State handling + 1440/1280 visual polish | PENDING |
| F13 | Live backend integration QA | PENDING |
| F14 | Documentation + final audit | PENDING |

## Verification Policy

After every milestone:

1. Run targeted deterministic tests and relevant type/lint/build checks.
2. Inspect the milestone diff and confirm protected paths are untouched.
3. Append verification evidence here and update the milestone table.
4. Create one coherent local commit.

Primary OOS and Sensitivity are never run as part of this work.

## Blockers

- None.

