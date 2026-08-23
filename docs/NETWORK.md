# Network and Rate-Limit Hardening

All four venue adapters share `FetchJsonTransport`. Requests are bounded centrally;
API GET handlers never use this transport.

Per origin the transport enforces:

- configurable concurrency and minimum start interval;
- request timeout and finite retry budget;
- exponential backoff capped at a configured maximum with bounded jitter;
- `Retry-After` for HTTP 429/418 when supplied;
- fast failure for permanent 4xx responses;
- a CLOSED/OPEN/HALF_OPEN circuit after repeated transient failures;
- operational timestamps, queue/in-flight counts, failure count, and last error.

One origin's queue and circuit are independent. A failed venue cannot occupy another
venue's concurrency budget or stop the backend.

Environment settings:

- `VENUE_HTTP_TIMEOUT_MS`, `VENUE_HTTP_RETRY_LIMIT`
- `VENUE_HTTP_RETRY_BASE_MS`, `VENUE_HTTP_RETRY_MAX_MS`
- `VENUE_HTTP_JITTER_RATIO`
- `VENUE_HTTP_CONCURRENCY`, `VENUE_HTTP_MIN_INTERVAL_MS`
- venue overrides with suffix `_BINANCE`, `_OKX`, `_BYBIT`, `_HYPERLIQUID`
- `VENUE_HTTP_CIRCUIT_FAILURES`, `VENUE_HTTP_CIRCUIT_COOLDOWN_MS`

Defaults are conservative local pacing controls, not claims about each venue's
published quota. They are adjustable without code changes. Deterministic
`npm run test:network` injects fetch/time/sleep/random and verifies concurrency,
pacing, Retry-After, jitter-free expected backoff, permanent errors, circuit open,
and half-open recovery without Internet access.
