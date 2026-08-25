# Performance and Retention

The backend keeps current API state in memory and writes continuity/history data to
SQLite. API reads do not wait on exchange requests. Rust is not warranted by the
measured workload; bounded I/O, retention, and indexed queries address the observed
growth source without adding a second runtime.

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

## Growth and request budgets

At 527 instruments and 96 closed 15-minute bars per day, candles can add about
50,592 rows per day. The measured database implies a rough upper planning rate of
about 9 MB/day before retention, though SQLite row mix and indexes make this only a
capacity estimate. The default 30-day candle window bounds the dominant live-table
growth. Multi-venue WebSocket feeds update in-memory state; slower REST collection
is centrally paced by `VENUE_REST_POLL_MS` and the per-origin transport budgets in
`docs/NETWORK.md`. A one-second opportunity scan operates only on cached tracked
books and does not issue requests.

## Retention policy

Maintenance starts after the API is listening, runs immediately and then every six
hours by default. Every table family is deleted in bounded batches (10,000 rows by
default), followed by `PRAGMA optimize` and a passive WAL checkpoint. A failure is
contained and reported in service status; it does not stop collection or the API.

| Data family | Default live retention |
|---|---:|
| Closed 15m candles | 30 days |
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
