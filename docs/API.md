# Backend API

All endpoints are read-only unless their method explicitly changes watchlist or
alert state. Market, venue, relative-value, and opportunity GETs consume completed
in-memory snapshots and never call an exchange.

## Response conventions

Snapshot responses use:

```json
{
  "data": {},
  "computedAt": 1700000000000,
  "stale": false,
  "coverage": {},
  "quality": {}
}
```

`coverage` and `quality` are present where meaningful. Missing financial values
are JSON `null`; measured zero remains `0`. Errors consistently use:

```json
{ "error": { "code": "STABLE_CODE", "message": "Human-readable message" } }
```

## Cached route families

- Health: `GET /api/health`, `GET /api/system/health`
- Operations: `GET /api/system/operations`
- Data quality: `GET /api/data-quality`, `GET /api/data-quality/:venue`
- Venues: `GET /api/venues`, `/api/venues/status`, `/api/venues/feeds`,
  `/api/venues/:venue/health`
- Instruments: `GET /api/instruments`,
  `GET /api/venues/:venue/instruments`; filters include `base`, `marketType`,
  `offset`, and bounded `limit`
- Always-on market: `/api/market/status`, `/api/market/breadth`,
  `/api/market/symbols`, `/api/market/symbols/:symbol`, `/api/market/stress`
- Event archive: `/api/events/active`, `/api/events`, `/api/events/:id` and the
  event overview/rotation/map/symbol subresources
- Market structure: `/api/market-structure/status`, `/api/market-structure`,
  `/api/market-structure/:symbol`, plus `open-interest`, `funding`, `liquidations`,
  and `taker-flow` symbol subresources
- Relative value: `/api/relative-value`, `/api/relative-value/:asset`
- Opportunities: `/api/opportunities/status`, `/api/opportunities`, and
  `/api/arbitrage/CROSS_EXCHANGE|FUNDING|BASIS`
- Watchlist and alerts: `/api/watchlist`, `/api/alerts/rules`,
  `/api/alerts/events`, and acknowledgement routes

Venue names and market types are validated. Unknown kinds and malformed pagination
return stable 400 errors. Existing v0.1.1 routes and response fields remain in place;
new operational fields are additive.

## Operations

- `GET /api/health` and `GET /api/system/health` expose combined readiness and
  cached venue/opportunity health.
- `GET /api/system/operations` exposes process-local counters, timings, coverage,
  sanitized request/circuit state, storage writes, retention, and graceful-shutdown
  state. Reading it never calls an exchange. See `docs/OBSERVABILITY.md`.

## Event availability and watchlist updates

`GET /api/events/active` returns 503 before the first usable market snapshot.
A successful response can contain `data: null` with a non-null `pendingEventId`
while samples await confirmation. Health reports market readiness and event
snapshot availability separately. An older snapshot retains its original timestamp.

`PUT /api/watchlist/:symbol` adds one symbol and `DELETE /api/watchlist/:symbol`
removes one. Both are idempotent and return the full updated list in a snapshot
envelope. The legacy `PUT /api/watchlist` replaces the full list and returns 204.
Invalid symbol, alert threshold, and pagination inputs return 400.

`GET /api/events/:id/structure` returns the latest aligned event structure with
`barCloseAt`, `capturedAt` and per-symbol rows. Each row includes its observation
time (`evaluatedAt`), which can be later than the candle close. A legacy or
mismatched archive returns `data: null`. Empty rows indicate no aligned symbols.
An unknown event returns 404 and disabled storage returns 503. The endpoint
never combines the event with live readings.

The event map accepts an optional `minLiquidityUsd` query in whole dollars.
With a positive floor, symbols without 24-hour quote volume are excluded.
The points and quadrant statistics use the same filtered sample. Omit the
parameter or use zero to show all available points in the selected sector.

## Version discovery

`GET /api/version` is available before the first market snapshot. It returns a
plain JSON object, including the active SQLite migration number or `null` if
storage is unavailable. Check `/api/health` separately for feed readiness.

```json
{
  "softwareVersion": "1.0.0",
  "apiVersion": 1,
  "modelVersion": "recovery-1",
  "schemaVersion": 5
}
```

See the [1.x compatibility policy](COMPATIBILITY.md) for the scope of these identifiers.
