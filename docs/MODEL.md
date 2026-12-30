# Analytical model

This document describes the implemented analytical vocabulary at an engineering level. Frozen research parameters and hypotheses remain authoritative in `research/specs/frozen-v1.json`; this document does not amend them.

The price layer uses closed 15-minute Binance USD-M Futures candles. See [Market Regime V2](REGIME_V2.md) for the separate contract evidence clocks. Percentages are represented in percentage points, timestamps are epoch milliseconds, and unavailable research values remain `null` rather than being replaced with zero.

## Recovery-2

Equal recovery values share competition rank and the midpoint percentile of the tied positions. A singleton has percentile 50. Display order remains unique. The event map uses relative one-hour momentum on its vertical axis. Both endpoints must align with the event sample. Sector and liquidity filters preserve the original reference median. [API migration](API.md#recovery-2-views).

## Market breadth and event times

For each symbol and timestamp, the detector measures close-to-window-high drawdown over the configured rolling window. The eligible cross-section produces median, P25, P10, dispersion, and breadth below −10%, −15%, −20%, and −30%.

An event may activate only when cross-sectional coverage is sufficient and the configured number of stress conditions is met. The model keeps three distinct times:

- **Event onset** — retrospective breadth deterioration preceding detection; used for crash geometry.
- **Event detection** — the triggering closed bar's `knownAt`; this is the earliest research information time.
- **Stress peak** — the worst component point within the active episode. Median, tail, and severe-breadth peaks are preserved independently.

## Crash anchors

- **FOMO High** — highest candle high in the configured pre-onset lookback.
- **Wick Low** — lowest candle low after onset. It describes the deepest intrabar print but never anchors recovery.
- **Structural Low** — lowest post-onset candle close with the configured number of subsequent closes above it. Ties select the later confirmed close.

Drawdown uses the FOMO high and structural low:

```text
drawdownPct = (structuralLow - fomoHigh) / fomoHigh × 100
```

## Recovery

Recovery Ratio maps the structural low to 0 and the FOMO high to 100:

```text
recoveryPct = (close - structuralLow) / (fomoHigh - structuralLow) × 100
```

Values may exceed 100 after a new high. **Max Recovery** is the greatest point-in-time recovery value observed from the confirmed structural low through the evaluation slice.

Recovery milestones T25, T50, T80, and T100 record the first later close reaching the corresponding recovery level. Unreached milestones are `null`.

Recovery slopes are ordinary least-squares slopes of recovery percentage points against elapsed hours within a trailing evaluation window. At least three aligned observations are required. Path efficiency compares net movement with total absolute close-to-close travel; recovery retention compares current recovery with the point-in-time maximum.

## EMA20 and EMA200

EMA series use an SMA seed after the full period, followed by the standard multiplier `2 / (period + 1)`. Values remain `null` during warm-up.

- **EMA test** — while previously below EMA200, price approaches within tolerance from below or crosses above.
- **EMA reclaim** — previous close was at or below the previous EMA200 and the current close crosses above the current EMA200.
- **EMA rejection** — after a genuine reclaim, the configured consecutive closes finish below EMA200.
- **HOLDING_EMA200** — price is above EMA200 but at or below EMA20 while EMA20 remains above EMA200.

Current EMA states use an explicit first-match order: `LEADER`, `TREND_RECOVERED`, `HOLDING_EMA200`, `RECLAIM`, `EMA200_REJECTED`, `TESTING_EMA200`, `BOUNCE`, then `BROKEN`.

Research EMA categories separately summarize the historical path as `NO_TEST`, `TESTING`, `RECLAIMED`, `RECLAIM_AND_HOLD`, or `REJECTED`. A current-state label is not substituted for the complete historical interaction record.

## Relative metrics

Forward and recovery comparisons are calculated against aligned BTC, ETH, and sector peers where the required point-in-time data exists. Sector membership comes from the maintained static taxonomy; unknown assets are classified as `Other`.

Factor validation keeps the event-eligible median, complete point-in-time universe median, BTC, ETH, and sector benchmarks as distinct fields. Rankings and correlations use only observations with both the factor and the relevant outcome available.

Volume Z is a robust comparison of recovery-window mean quote volume with equal-length historical baseline windows. Taker Buy is the ratio of taker-buy base volume to total base volume over the evaluated recovery path. Neither is order flow from private accounts.

## Market-structure explanation

The separate market-structure engine aligns price, OI, funding, liquidation, and
closed-kline taker flow at one explicit evaluation time. It returns `RISK_REBUILD`,
`SHORT_COVERING`, `LEVERAGED_CHASE`, `FAILED_RECOVERY`, `NEUTRAL`, or `INCOMPLETE`
from transparent thresholds. Confidence means source completeness only; it is not
direction probability, expected return, or validated Alpha. Missing history remains
`null`, while zero is used only for a measured zero over proven coverage.

## Relative value and opportunities

Multi-venue relative value uses executable buy ask versus sell bid for direction
and labels raw mid spreads theoretical. Fair values group only matching base, quote,
and settle units. Funding annualization is shown only when the actual interval is
known. The depth model walks available levels with explicit quantity/multiplier
units and never extrapolates beyond the book.

An opportunity can be `ACTIONABLE` only when books are live, fresh, aligned,
same-unit, deep enough for the target notional, both fees are explicitly configured,
and modeled net edge is positive. This is input-quality classification, not a trade
instruction or guarantee of simultaneous fills.

## Research interpretation

These definitions produce descriptive measurements. A measurement becomes a supported predictive factor only after an adequate pre-registered OOS result. Frozen V1's Recovery Slope 2h primary hypothesis failed to replicate, so the current model must not be described as validated Alpha.
