# Research methodology

The research subsystem evaluates whether descriptive recovery measurements contain repeatable forward relative-strength information. It is separate from the live monitoring terminal and does not establish a trading strategy.

## Development and frozen specification

The development sample spans `2026-02-24T00:00:00.000Z` through `2026-08-23T05:00:00.000Z`. Development analysis informed a pre-registered specification, then `research/specs/frozen-v1.json` fixed the event rules, point-in-time universe, recovery geometry, EMA definitions, factor directions, hypotheses, horizons, and decision rules before the primary OOS run.

Frozen V1 identity:

```text
specHash: ef7a3f576517256a7e88de35ce45ad02682e484bd942da350580773209a35bae
frozen spec SHA-256: aa2b8cb51a06b963a0c609c169ec913d0a8f65a6b3ec02f736ac433a8274ccb6
original run-start source-tree hash: 147b34309b5af4430e8f8c10e7c7516e078c2d27e944010b37417199a58d62be
```

The machine-readable specification is authoritative. This document does not replace or redefine it.

## Primary OOS sample

The primary OOS interval spans `2025-02-24T00:00:00.000Z` through `2026-02-23T23:59:59.999Z`, without development/OOS overlap. The primary universe is the Top 100 by the frozen historical-liquidity rule, known immediately before retrospective event onset (`PRE_ONSET`).

The run detected 21 events and all 21 were usable.

## Event-level inference

Individual symbols from one market crash are not treated as independent macro events; event-equal statistics are primary. Symbol-level Spearman correlations and top-versus-bottom spreads are first calculated within each event. The aggregate then gives every event equal weight, regardless of its number of eligible symbols.

This prevents a large cross-section from one episode from dominating several smaller, independent episodes. Symbol counts remain useful for coverage and within-event precision, but they are not substituted for the number of macro events.

## Point-in-time universe and no-lookahead rules

- Historical liquidity uses only completed bars available before the universe anchor.
- Listing/trading availability and continuous warm-up history must exist at the event time.
- Liquidity rank and Top-N membership are recomputed historically, not projected backward from the current universe.
- Event detection is known only at the closing time of the triggering bar.
- Retrospective event onset is used for crash geometry, never as a tradable information timestamp.
- Factor evaluation begins at `eventDetectedAt` plus the frozen evaluation horizon.
- Factor anchors, structural lows, milestones, EMA interactions, maxima, and ranks are sliced to the evaluation information set.
- Forward outcomes begin only after evaluation and are not used to construct factors.

## Frozen V1 result

The primary hypothesis tested whether higher Recovery Slope 2h, measured four hours after detection, predicted stronger subsequent 12-hour performance relative to BTC.

```text
Events detected / usable:     21 / 21
Median event IC:              -0.0823722457
Positive IC events:           5 / 21
Median top-bottom spread:     -1.2912406486%
Positive spread events:       6 / 21
Primary decision:             FAILED_TO_REPLICATE
```

The secondary retention-and-EMA-hold hypothesis also failed. The negative OOS result is retained prominently because it is part of the research record, not an output to optimize away.

## Sensitivity status

Universe-size and timing sensitivity work was stopped before completion. The repository records Top50, Top200, ALL_ELIGIBLE, and PRE_DETECTION as:

```text
NOT COMPLETED
```

No partial result is interpreted as evidence, and sensitivity diagnostics cannot replace the Top100/PRE_ONSET Primary result. Repository verification does not restart these jobs.

## Descriptive indicators versus predictive Alpha

Recovery level, breadth, structural lows, milestones, EMA interaction, volume, and relative comparisons are useful **descriptive market-state indicators**. They organize what happened and how symbols differ after a broad deleveraging event.

Predictive Alpha requires stable out-of-sample association with future returns under a pre-registered test. Frozen V1 did not validate Recovery Slope 2h as predictive Alpha. The monitoring terminal remains useful independently of that result, but its rankings must not be presented as expected profit or trading advice.

## Artifacts and reproducibility

Compact integrity artifacts are committed under `research/output/oos/frozen-v1/`. Large raw factor observations, full diagnostics, historical candles, contract caches, and feature matrices are excluded from Git.

Deterministic implementation checks run with:

```bash
npm run verify
```

Offline development reports can be regenerated with the explicit `research:*` scripts. Reproducing the complete Frozen OOS run requires public historical Binance data and is intentionally a separate, long-running operation; it is never triggered by installation, build, tests, or repository finalization.

## Separate Research V2 namespace

Market-structure coverage and point-in-time explanatory features live separately in
[RESEARCH_V2.md](RESEARCH_V2.md). Research V2 does not amend Frozen V1, and its
initial report evaluates coverage only—no future outcome or Alpha mining.
