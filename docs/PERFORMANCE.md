# Performance and Retention

The backend keeps current API state in memory and writes continuity/history data to
SQLite. API reads do not wait on exchange requests. Rust handles numerical
batches, and prepared statements and conditional writes reduce redundant
storage work. The API, SQLite repositories and exchange clients run in Node.

## Offline engine measurements

- `npm run profile:incremental` compares a new worker against a persistent
  worker for six rolling updates on 500 synthetic symbols with 500 bars each.
  Each pair must produce exactly equal results. The scenario has no active crash.
  It includes transfer, computation and worker startup on the cold side.
- `npm run profile:venues` checks feed and scan parity, then measures batches
  of 50,000 synthetic frames per venue and scans for one and 25 base assets.
  The UTF-8 copy across the Wasm boundary can outweigh parsing savings on
  short frames. Compare each venue separately.
- `npm run profile:core` compares direct TypeScript and Wasm snapshot calls on
  a synthetic crash, including chart serialization, without worker startup.
- `npm run profile:recovery` and `npm run profile:recovery -- --bars=2880`
  exercise worker startup, event persistence, backup and restore on temporary
  databases. Every symbol detail is checked against the restored archive.

Pass `--check-baseline` to the recovery profiles to use default model settings
and compare the event, rankings, overview, map and all 315 charts against the
pre-refactor fixture from `428305f`. CI checks both history lengths. A mismatch
requires reviewing the changed model output before updating the fixture.

These workloads measure different paths. None measure live venue latency.
Run the profiles separately and repeat on the target machine before sizing it.

## Reproducible local profile

Run `npm run profile:backend`. The command opens the configured SQLite database
read-only, reports file/page sizes and row counts, and times 100 executions of four
representative indexed history reads. It does not start collectors, call exchanges,
run research, or modify data.

The 2026-08-24 pre-retention baseline on the active development database was:

- SQLite file: about 49 MB (12,526 4 KiB pages, no free pages).
- `candles_15m`: 262,500 rows; `market_structure_observations`: 20,972 rows;
  `instruments`: 527 rows.
- Repository `.cache`: about 3.9 GB, primarily separate historical research input.
- Built frontend/server output: about 1.9 MB.

These are local measurements, not production capacity guarantees. Use the profile
command on the deployment volume when sizing a host.

## Recovery profile

Run `npm run profile:recovery` and `npm run profile:recovery -- --bars=2880`.
Each process generates 500 contracts (315 eligible), uses a fixed clock and
temporary SQLite, times one rebuild including persistence, and checks a restored
backup against every chart and the four snapshot families. The process RSS
high-water mark is sampled before backup. Timer gaps include a nominal 10 ms
interval. Fastify health latency includes timer queue delay but excludes the
network. These runs omit exchanges, UI rendering and concurrent scanners.

Two local runs per case on Node 26.0.0, using the same fixture on each revision:

| Revision | Bars | Peak RSS (MiB) | Update (ms) | Maximum timer gap (ms) | Maximum queued health latency (ms) |
|---|---:|---:|---:|---:|---:|
| 1.0.1 | 500 | 469–498 | 704–852 | 183–261 | 174–252 |
| 1.0.2 | 500 | 417–430 | 549–602 | 62–123 | 52–113 |
| 1.0.1 | 2880 | 1355–1548 | 4367–4451 | 1448–1555 | 1439–1546 |
| 1.0.2 | 2880 | 967–1170 | 2602–3391 | 78–132 | 69–122 |

Event IDs and SHA-256 digests of event, assets, overview, map and charts
matched across revisions for both lengths. The two long runs had timer p99
of 17–21 ms (previously 13 ms). The largest stalls fell while p99 rose.
Flat synthetic prices compress especially well. Measure a representative
deployment before sizing a host.

## Growth and request budgets

At 527 instruments and 96 closed 15-minute bars per day, candles can add about
50,592 rows per day. The measured database implies a rough upper planning rate of
about 9 MB/day before retention, though SQLite row mix and indexes make this only a
capacity estimate. The default 30-day candle window bounds the dominant live-table
growth. Multi-venue WebSocket feeds update in-memory state; slower REST collection
is centrally paced by `VENUE_REST_POLL_MS` and the per-origin transport budgets in
`docs/NETWORK.md`. A one-second opportunity scan operates only on cached tracked
books and does not issue requests.

## Archive capacity

At startup and each maintenance interval, `storageMaintenance.capacity` in
`/api/system/operations` reports available space, main file and WAL bytes,
sample timestamps, change in combined file sizes, and a low-space flag.
File size can decrease on checkpoint. A missing measurement or first delta
is null. The warning threshold is `STORAGE_MIN_FREE_BYTES` (2 GiB by default).
A warning does not remove archives. Use the offline backend profile to
separate table and index pages. Per-kind payload bytes (including STRUCTURE)
are part of table pages, and WAL may hold copies. Do not add these figures.

Large snapshot JSON is stored in a versioned Zstandard envelope when smaller.
The API still returns the same fields. Keep a pre-upgrade backup for rollback.

## Retention policy

Maintenance starts after the API is listening, runs immediately and then hourly
by default. Every table family is deleted in bounded batches (10,000 rows by
default), followed by `PRAGMA optimize` and a passive WAL checkpoint. A failure is
contained and reported in service status; it does not stop collection or the API.

| Data family | Default live retention |
|---|---:|
| Closed 15m candles and always-on market snapshots | 30 days |
| Non-liquidation market structure | 30 days |
| Raw liquidation observations | 7 days |
| Venue health history | 30 days |
| Stress diagnostics | 365 days |

Durable events, event snapshots, alert rules/events, watchlists, opportunities,
coverage intervals, and exchange metadata are not automatically deleted. They are
lower-volume continuity or audit records and require an explicit future policy.

The live retention job never traverses `.cache/research`, `research/output`, or the
Frozen V1 specification/output tree. Research history remains an explicitly managed
offline dataset. Configure windows and batch size with the documented variables in
`.env.example`; values are milliseconds and invalid values fall back safely.

SQLite does not automatically shrink its main file after row deletion. Reusable
free pages are expected and prevent equivalent regrowth. An operator may schedule
an offline, backed-up `VACUUM` if physical file reclamation is required; the live
service intentionally avoids that blocking operation.

## Long events

Before 1.0.2, a synthetic 500-symbol run with 2,880 bars per symbol peaked near 1.5 GB
of process memory and paused the main thread for up to 1.6 seconds. Budget
additional space for SQLite and the operating system. In this workload the
event snapshots alone added about 43 MB per day before structure archives.
These are sizing observations, not hard limits. Monitor volume growth.

When an automatic event's pre-crash baseline no longer fits in the configured
history window, tracking ends at its last observation. The archive shows
Expired (`HISTORY_LIMIT`), which does not imply recovery. With the defaults,
this happens about 27 days after onset. A restart skips the obsolete backfill.
