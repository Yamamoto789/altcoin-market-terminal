# Research methodology

New recovery-2 summaries exclude undefined Spearman correlations when either series is constant. A genuine zero correlation remains in the sample. A quintile cutoff includes every tied member. If the two tails overlap, the spread is undefined. The [market regime rules](REGIME_V2.md) have separate synthetic checks. Previously published frozen results below have not been recomputed.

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

The run detected 21 events and all 21 were usable for the primary hypothesis.
The holdout predates the development period. It tests an earlier historical regime,
so it cannot establish forward performance on newly arriving data.

## Event-level inference

Individual symbols from one market crash are not treated as independent macro events; event-equal statistics are primary. Symbol-level Spearman correlations and top-versus-bottom spreads are first calculated within each event. The aggregate then gives every event equal weight, regardless of its number of eligible symbols.

This prevents a large cross-section from one episode from dominating several smaller, independent episodes. Symbol counts remain useful for coverage and within-event precision, but they are not substituted for the number of macro events.

## Detector timing and cooldown

The historical breadth profile uses a −8% median drawdown condition alongside
breadth thresholds and a default cooldown of 96 adequately covered 15-minute
bars. Live defaults use −15% and four bars. The cooldown starts after exit
confirmation. Bars with insufficient coverage do not advance it. Another stress
bar during cooldown remains in the diagnostics but cannot begin a new episode
or update the prior episode's recorded peak.

For example, the archive detected the 2025-10-10 episode at 19:29:59.999 UTC.
The larger drawdown in the bar opening at 21:15 UTC fell within cooldown. The
original H1 evaluation at 23:29:59.999 UTC could still observe it. Event counts
therefore describe separated episodes and can omit later intraday stress peaks.

### Stress recorded during cooldown

New development runs and diagnostic replays describe that hidden stress
separately. Detection, event counts, recorded peaks and factor evaluation times
stay the same, and the archived Frozen V1 files are not rewritten.

- `cooldown-stress.csv` has one row per wave with its start, last stress bar,
  clearing time, stress bars, duration, and median, tail and breadth peaks.
  `deeperThanEvent` marks a median drawdown worse than the event's recorded peak.
  An event without a recorded wave keeps one row with an empty `wave`.
- In `validate` mode and diagnostic replays, `events.csv` appends `cooldownStatus`,
  wave and stress-bar counts, unobserved bars, and the worst median drawdown.
  `research-summary.json` holds the totals and per-event detail under
  `cooldownStress`.

A wave ends after the same number of consecutive calm bars that closes an event,
so a shorter pause stays inside one wave. Times are closed-bar known-at times.
Stress before the exit confirms still belongs to the event. Stress on the first
covered bar after cooldown opens a new event. A wave that reaches the boundary is
marked `COOLDOWN_END` and counts only its cooldown bars, so the next event's
detection time can be later than the start of that stress.

Bars that are absent or below the coverage floor count as `unobserved`. They do
not advance the cooldown or confirm that a wave cleared. `INCOMPLETE` means the
history ended first, and `NOT_STARTED` means the event never confirmed an exit.
Zero waves with unobserved bars means none was observed, not that none occurred.
Reports written before this change lack these fields.

## Point-in-time rules for new analyses

- Historical liquidity uses only completed bars available before the universe anchor.
- Listing/trading availability and continuous warm-up history must exist at the event time.
- Liquidity rank and Top-N membership are recomputed historically, not projected backward from the current universe.
- Event detection is known only at the closing time of the triggering bar.
- Retrospective event onset is used for crash geometry, never as a tradable information timestamp.
- Factor evaluation begins at `eventDetectedAt` plus the frozen evaluation horizon.
- Factor anchors, structural lows, milestones, EMA interactions, maxima, and ranks are sliced to the evaluation information set.
- BTC and ETH are benchmarks. They and other default exclusions have no liquidity rank or weight in altcoin stress, factor, sector, or universe samples.
- Membership is fixed before testing the current bar for a drawdown. A missing Top-N bar reduces coverage. A lower-ranked contract cannot fill that slot.
- Forward outcomes require a fresh starting close and a complete, ordered path at the expected interval. A gap invalidates both return and excursion metrics for that horizon. In diagnostic replays the path must end within the requested period.
- Benchmark hit rates use only observed comparisons. An empty comparison set yields a null result. H1 sample size counts events with a computable IC, and the H2 spread requires both groups to have observations.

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

The secondary retention-and-EMA-hold hypothesis also failed. Only 13 of 21 events had both comparison groups for its spread. The negative OOS result is retained prominently because it is part of the research record, not an output to optimize away.

The original archive included BTC and ETH in the historical Top 100 and could
replace missing drawdowns before ranking. The published figures retain those
limitations. The corrected selection and coverage rules apply to new analyses
only. No revised estimate is implied.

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

Check the local inputs before considering a large replay.

```bash
npm run research:oos -- --preflight
```

This read-only check validates the frozen specification, date separation,
development period, report columns and event counts. It lists every missing
development report in one error. The expected files under
`research/output/multi-event/` are `research-summary.json`, `events.csv`,
`event-stress-diagnostics.csv` and `interaction-tests.csv`. A fresh clone
usually needs these reports restored from the matching development run.

The check counts local Binance and Data Vision candle JSON files without
contacting the exchanges, reserving a run ID or creating any directories. File
counts alone cannot establish date coverage. The full diagnostic still needs
network access for the instrument universe, archive manifest and missing candles.

The research writer protects the entire `research/output/oos/` archive. A
diagnostic run requires the existing development summary and CSVs in
`research/output/multi-event/`, public historical data, and an explicit fresh
run ID, for example `npm run research:oos -- --run-id=diagnostic-01`. It
reserves `research/output/replays/diagnostic-01/` exclusively before requesting
market data. A failed or interrupted run retains its directory. Reuse is refused.

New run records identify `DIAGNOSTIC_REPLAY`. The source digest covers TypeScript
files under `server/`, `scripts/` and `handoff/`, plus the root `package.json`,
`package-lock.json` and `tsconfig.server.json`. Hidden paths, symlinks,
dependencies, caches, reports and local launchers are excluded. The frozen spec
has its own digest. The new digest scope differs from the original tree hash.
A replay of a previously observed holdout cannot provide independent confirmation
of a revised hypothesis.

## Separate Research V2 namespace

Market-structure coverage and point-in-time explanatory features live separately in
[RESEARCH_V2.md](RESEARCH_V2.md). Research V2 does not amend Frozen V1, and its
initial report evaluates coverage only—no future outcome or Alpha mining.

## Parallel development replay

After building the native addon, `research:events` and `research:validate`
can use `--workers=3` to distribute historical features across up to three Rust
threads. The default is the smaller of four and the available CPU count.
The accepted range is 1 through 8. Each symbol stays on one thread so the
prefix sum order and gap handling are independent of scheduling. Per-call
batches are limited to 32 MiB. Use `AMT_COMPUTE_ENGINE=ts` for series longer
than 599,185 bars per symbol. The CLI reports the engine and peak thread count.
Liquidity calculated from a closed bar affects membership from the next open.
TypeScript still orders members, detects episodes and aggregates observations.
The frozen OOS command retains the reference path and does not enable native
replay. Use `npm run test:engine` for synthetic parity without network or files.
