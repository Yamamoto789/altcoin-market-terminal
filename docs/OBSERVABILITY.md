# Backend Observability

The backend exposes lightweight in-process operational telemetry at
`GET /api/system/operations`. It requires no agent, collector, or external metrics
service, and reading it does not trigger exchange requests.

The response contains:

- process start time, uptime, memory, Node version, and graceful-shutdown state;
- model/always-on snapshot attempts, successes, failures, duration, coverage,
  event detection, alert count, and storage-write counters;
- multi-venue REST collection cycles, duration, discovery/tracking coverage,
  connection state, reconnect/failure state, and health-write counters;
- per-origin HTTP queue, concurrency, circuit state, last request/success/failure,
  and sanitized error;
- opportunity calculation coverage, duration, failures, persistence writes, and
  alert count;
- retention cadence, configured windows, attempts, deletion result, and failures.

Counters are process-local and reset at restart. Durable venue health, opportunity,
event, alert, and snapshot records remain available through their domain APIs and
SQLite where applicable. Timestamps are UTC epoch milliseconds except structured
log `at`, which is ISO 8601 UTC.

Startup, shutdown, snapshot completion/failure, venue collection completion, and
storage failures are emitted as one-line JSON records. Known credential-shaped
keys and bearer/query credential values are redacted; operational call sites also
pass only public venue, count, timing, state, and sanitized error data. Do not add
request headers or environment dumps to log fields.

`SIGINT` and `SIGTERM` stop snapshot timers, opportunity scans, venue streams,
maintenance, the Fastify listener, and SQLite in order. Duplicate signals do not
start a second shutdown.
