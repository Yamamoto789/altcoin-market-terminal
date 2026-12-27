# Market-Structure Research V2

Research V2 is a separate explanatory namespace. It does not modify Frozen V1,
does not reuse Frozen V1 outputs as a new hypothesis, and does not claim predictive
Alpha. Its first gate is point-in-time data coverage.

## Point-in-time feature contract

Every feature row carries `namespace = RESEARCH_V2`, an explicit `sample`
(`DEVELOPMENT` or `OOS`), `universeKnownAt`, `evaluationAt`, source timestamps,
missing fields, and `knownAtInvariant`. Every selected source must satisfy:

```text
knownAt <= evaluationAt
```

The current V2 feature set is:

- OI delta and OI source timestamp;
- funding rate, funding delta, condition, and source timestamp;
- full-window and observed liquidation imbalance with explicit coverage;
- closed-candle taker imbalance;
- Price × OI state;
- Price × Funding state;
- the frozen deterministic M6 descriptive classification and completeness.

No future-return field is built or read. Every feature row records
`outcomeEvaluationPerformed = false`.

## Universe and inference

`buildResearchV2PointInTimeUniverses` reuses the historical listing, continuous
warm-up, and pre-event liquidity eligibility rules. The default universe timestamp
is immediately before retrospective event onset (`PRE_ONSET`), while evaluation
begins from `eventDetectedAt`.

In SQLite mode, archived events supply the timestamps only. The CLI rebuilds
the Top 100 from 15-minute Binance USDT perpetual candles with seven days of
trailing liquidity, 72 hours of pre-crash history and a 200-bar EMA warm-up.
BTC, ETH and the other default exclusions are omitted. The latest rotation
snapshot and saved recovery anchors cannot determine historical membership.
A short or gapped local archive can leave an event with zero eligible symbols.
The event stays visible in the coverage denominator. Local instrument and candle
retention still limit the historical contracts the CLI can reconstruct.

Coverage aggregates use events as the inference unit. Symbol counts describe data
availability inside an event; they are not treated as independent macro samples.
Development and OOS events cannot be mixed in one report.

The CLI may also consume already-generated `events.csv` and
`universe-by-event.csv`. Only rows explicitly marked `included=true` enter the
event universe after benchmark and default exclusions. The importer rejects
inconsistent or post-onset `universeKnownAt` timestamps. For legacy files
without that field it assumes one millisecond before onset. The event coverage
CSV identifies imported membership as `DECLARED_PRE_ONSET_CSV`. The caller
must supply a pre-onset selection, since the file alone cannot establish its
provenance.

## Liquidation coverage

Migration 4 stores explicit liquidation WebSocket coverage sessions. A graceful
disconnect closes the interval. A prior interval left open by an abrupt process
exit is conservatively collapsed at its start on the next collector startup, so
unknown downtime is never reported as covered.

Historical classification selects one interval that fully covers the M6 window or,
when none exists, the largest overlapping interval and marks it `PARTIAL`.
Full-window metrics remain `null` for partial or absent coverage. Older observations
captured before migration 4 remain valid raw events, but they do not prove a
continuous coverage interval.

## Coverage report

The report answers both event-level and observation-level availability for OI,
funding, liquidations, taker flow, classifiable M6 states, and fully complete M6
states. It also records source ranges and `liquidationCoverageFrom`.

From durable event archives:

```bash
npm run research:v2:coverage -- --sample=DEVELOPMENT
```

From an existing point-in-time historical event/universe run:

```bash
npm run research:v2:coverage -- \
  --sample=DEVELOPMENT \
  --events-file=research/output/multi-event/events.csv \
  --universe-file=research/output/multi-event/universe-by-event.csv
```

Local-only outputs are written under `research/output/v2/`:

- `coverage-summary.json`
- `event-coverage.csv`
- `feature-coverage.csv`
- `coverage-config.json`

These reports are ignored by Git. They are not Frozen V1 artifacts.

## Initial local coverage audit — 2026-08-24

The current local Development artifacts contain 3 events and 300 point-in-time
event-symbol observations:

| Coverage | Events with any usable data | Usable observations |
|---|---:|---:|
| OI delta | 0 / 3 | 0 / 300 |
| Funding delta | 1 / 3 | 73 / 300 |
| Liquidations | 0 / 3 | 0 / 300 |
| Taker imbalance | 1 / 3 | 100 / 300 |
| Classifiable M6 | 0 / 3 | 0 / 300 |
| Fully complete M6 | 0 / 3 | 0 / 300 |

Funding coverage in the event-scoped report spans epoch milliseconds
`1784649600002` through `1787389200002`. Taker coverage spans
`1787053499999` through `1787390099999`. Event-time OI and proven liquidation
coverage are absent. Current locally collected OI begins after these evaluation
timestamps; it is not projected backward. Pre-migration liquidation observations
do not establish continuous coverage and remain unusable for full-window research.

This audit is a data-availability result only. No predictive outcome, threshold
tuning, composite score, development finding, or new OOS test was performed.

## Next research gate

Future explanatory analysis may begin only after sufficient coverage is collected.
Any interesting Development association must be labelled `DEVELOPMENT FINDING`.
A predictive hypothesis would require a separate freeze before any new OOS run.
