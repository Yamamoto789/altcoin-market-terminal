# Fib / R event studies

Choose **Event History → Fib / R Backtest**. A symbol detail chart can switch
between the two grids without changing event classification, markers or alerts.
The chart follows the displayed snapshot. The research view independently
freezes the first eligible anchors. A later low can make those grids differ.

## Reproduce a study

Use a completed multi-event export with both `events.csv` and
`universe-by-event.csv` from the same run. The existing
`npm run research:validate` builds these under `research/output/multi-event`.
They are local research outputs. A checkout with only the compact Frozen V1
artifacts needs to generate or supply the membership file first.

Choose a UTC cutoff before inspecting outcomes. The following is an example.

```sh
npm run research:fib -- --source research/output/multi-event \
  --run-id example-24h --split 2026-07-01T00:00:00Z --hours 24 --cost-bps 10
npm run research:fib -- --input research/output/replays/example-24h/paths.json \
  --run-id example-4h --hours 4 --cost-bps 20
npm run test:fib
```

The first command reads public Binance 15-minute candles for each included
contract around each event. It skips unavailable histories and records
exclusions. The second command works offline. It can shorten the window or
change costs without fetching candles. Longer windows can exhaust saved data.
Each run reserves a new directory below `research/output/replays`. No existing
run or frozen baseline is overwritten.

Import `paths.json` in the browser to replay both periods, change sector, costs
or horizon, and inspect trades. Files are parsed locally (32 MiB maximum).
The browser defaults to the holdout and the saved parameters. A calendar split
chosen after seeing the episodes is exploratory. Repeated tuning on the
holdout invalidates a claim of independent validation.

## Data and timing

- The CLI uses the supplied membership ledger. It inherits upstream symbol
  selection, listing history and data-coverage limitations. It never selects
  assets by future return. Explicit membership timestamps must be no later
  than detection. A legacy ledger without timestamps cannot verify that fact.
- The API serves one event at `GET /api/events/:id/fib`. It uses the selected
  rotation snapshot and matching symbol revision. The Pages demo uses its
  recent candle window. Both are conditional on snapshot membership and are
  descriptive. Neither recreates an independent historical universe.
- The high comes from the pre-onset window (default 72 hours). Start testing
  closed prefixes at detection. Freeze the first eligible structural low
  within six hours using the model settings (default drawdown at least 15%,
  then two strictly higher closes). No wick substitution or later redrawing.
  Stop at the first missing or invalid bar. Each path starts at confirmation
  or detection, whichever came later. The CLI limits each request to 1500 bars.
- Keep the earlier event if possible observation windows overlap. Assign by
  detection time. Purge development events whose maximum formation plus
  observation window could reach the holdout. A truncated path is never a
  failed signal. Fixed-window denominators include complete paths only.
  A path can end early because of delisting or gaps, so inspect missingness.

## Metrics and execution

- `levels.csv` reports first attainment including the initial close, the
  initial count separately, median hours among hits, later losses divided by
  hits, and reclaims divided by losses. End breadth uses each complete path
  at the same elapsed hour. Latest snapshot breadth requires a close at the
  snapshot timestamp. Empty denominators display a dash.
- `transitions.csv` compares every ascending pair. When both levels are first
  reached on one bar, neither an ordered success nor a failure is inferred.
- `trades.csv` models a separate long for each threshold. The first qualifying
  close, including the initial close, signals a fill at the next open. A hit
  on the final close cannot enter. Exit at the fixed horizon close. Net return
  is exit × (1 − cost) / (entry × (1 + cost)) − 1. Cost is an assumed combined
  fee and slippage per side in basis points. No leverage, funding, liquidity
  model, stop or live orders. Adverse excursion uses closes only.
- `strategies.csv` separates per-fill results from equal-event returns. Within
  an event, each complete asset receives equal weight and idle cash earns zero.
  Event means then receive equal weight. Threshold trades overlap and must not
  be summed as portfolio P&L. `comparisons.csv` subtracts R from Fib on matched
  events in percentage points. Shared levels 50 and 100 are calculated once.
  Sector rows use the project's static taxonomy.
- `summary.json` records split, parameters, event coverage and exclusions.
  Offline runs inherit paths and cannot recover previously excluded candles.
  Retain the original source summary for audit.
