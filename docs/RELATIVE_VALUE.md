# Relative Value Engine

The relative-value engine is a descriptive, read-only calculation over the latest
multi-venue cache. It does not fetch exchanges, place orders, estimate guaranteed
profit, or feed the Frozen V1 Recovery model.

## Perpetual comparisons

For each same-base perpetual pair, the engine reports:

- venue mids and their raw mid-price spread (theoretical only);
- both executable directions using `buy ask` and `sell bid`;
- a median fair-value reference and each venue's basis to it;
- current funding-rate differential, each venue's actual funding interval,
  annualized equivalents for display, next funding timestamps, and a funding-window
  mismatch flag;
- quote age, cross-venue timestamp skew, health, and quality issues.

Fair value is grouped by base, quote, and settle asset. USDT and USDC are never
assumed to be interchangeable without an FX/conversion input. A cross-stablecoin
pair may retain its explicitly flagged raw price comparison, but its fair value is
`null` and `executableInputs` is false.

## Executable-input meaning

`executableInputs=true` means only that both live bid/ask inputs are fresh,
time-aligned, non-crossed, connected, and share quote/settle units. It is not yet an
actionable opportunity. Fees, bounded depth, slippage, capacity, and final
theoretical/actionable classification belong to the opportunity scanner.

Defaults:

- maximum quote age: 10 seconds;
- maximum leg timestamp skew: 5 seconds;
- maximum funding timestamp alignment tolerance: 5 minutes.

Missing observations remain `null`; a real measured zero remains `0`.

## API and verification

- `GET /api/relative-value` returns the cached-derived snapshot with `computedAt`,
  `stale`, coverage, fair values, and pair comparisons.
- `npm run test:relative-value` is deterministic and offline.
- `npm run smoke:relative-value` validates current public BTC perpetual inputs but
  never asserts that a profitable spread exists.
