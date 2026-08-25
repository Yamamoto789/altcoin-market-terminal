# Data Quality

Data quality is a first-class snapshot, not a boolean attached after calculation.
`GET /api/data-quality` consolidates venue health/capabilities, per-instrument field
freshness, request failures, cross-venue timestamp alignment, coverage, and actual
historical availability. `GET /api/data-quality/:venue` narrows the same cached
snapshot to one venue.

## Value semantics

- `null` means unavailable or unknown.
- `0` means a real measured zero.
- Presence checks are nullish checks; funding rate `0` and OI `0` remain available.
- Market-structure confidence remains `DATA_COMPLETENESS_ONLY`, never probability.

Each tracked instrument reports `FRESH`, `STALE`, `MISSING`, or
`FUTURE_TIMESTAMP` for top-of-book, ticker, funding, OI, mark, index, and depth.
Current defaults are 10 seconds for top-of-book, 120 seconds for centralized REST
snapshots, and 5 seconds tolerated clock lead. A quote farther in the future is not
clamped into fresh state: it blocks executable-input and actionable classification.

## Coverage

The snapshot reports configured/connected venues, discovered/tracked instruments,
available/expected fields, relative pairs, aligned pairs, executable-input pairs,
and theoretical/actionable opportunity counts. Per-venue request errors and last
successful timestamps remain visible even when another venue is healthy.

Historical coverage is explicit:

- Binance liquidation history is unavailable before live capture starts; the actual
  live coverage start is exposed.
- Multi-venue top-of-book and REST snapshots are current-cache inputs and are not
  presented as retained historical series.

No missing period is backfilled with a fabricated zero.
