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
  `/api/venues/:venue/health`, `/api/venues/depth`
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

### Recovery-2 views

`GET /api/market/status` includes `data.regimeV2` with four windows and separately timed contract evidence. See [the rule reference](REGIME_V2.md) and [field types](../handoff/regime.ts).

Add `view=2` to event overview, rotation (GET or POST) and map queries to request the current display model. The default v1 projection retains numeric placeholders for empty sectors and rotation summaries and the original recovery-alpha map. Always inspect the corresponding counts. The new view preserves missing values as null and maps recovery percentile against 1h return minus the event median in percentage points. Positions on a boundary are neutral. Missing 1h readings are unavailable and have no y coordinate. Point size is nullable. Archived payloads keep their original observations.

## Version discovery

`GET /api/version` is available before the first market snapshot. It returns a
plain JSON object, including the active SQLite migration number or `null` if
storage is unavailable. Check `/api/health` separately for feed readiness.

```json
{
  "softwareVersion": "1.0.2",
  "apiVersion": 1,
  "modelVersion": "recovery-2",
  "schemaVersion": 5
}
```

See the [1.x compatibility policy](COMPATIBILITY.md) for the scope of these identifiers.

## Cached L2 order book

`GET /api/venues/depth` returns the tracked instrument catalog and the first
book. For a specific book, URL-encode its catalog ID in the `instrument` query,
for example `/api/venues/depth?instrument=OKX%3APERPETUAL%3ABTC-USDT-SWAP`.
Unknown IDs return 404. Reads never open subscriptions or request a REST seed.

The snapshot envelope contains `data.instruments`, `selected`, `l2` and `depth`.
The catalog labels the unit of each size. Each side is sorted best first.
`depth.knownAt` is the published exchange timestamp in milliseconds. Sequence
IDs are strings, or null for Hyperliquid. `l2.sourceAt` can lead the visible
revision during clock skew. `depth` is null when an enabled stream has no
publishable book. `l2` is null on the REST path. See [stream states](STREAMING.md#incremental-l2-depth).

## L2 history and live individual orders

These read-only routes use the standard snapshot envelope. They read local
state and never open connections in response to a query.

- `GET /api/venues/history` returns `state`, `maxMiB` and retained instruments
  with `id`, `unit`, `first`, `last`, `firstId` and `lastId`. Times are UTC epoch
  milliseconds. States are RECORDING, DISABLED, LOW_SPACE, WRITE_FAILED or
  UNAVAILABLE. An empty catalog can mean synchronization is still pending.
- `GET /api/venues/replay?instrument=BYBIT%3APERPETUAL%3ABTCUSDT&limit=128`
  returns `instrument` and ascending `frames`. Each contains an increasing
  `id`, availability time `at` and either null depth (gap) or a full window
  of `bids`, `asks`, `knownAt` and `sequence`. Start at the earliest retained
  frame or choose one cursor. `at` starts with the last frame available at
  or before that time and includes subsequent frames in the page. No preceding
  frame yields an empty page. `after` and `before` use exclusive frame IDs.
  Use `end=lastId` to pin an inclusive upper bound across pages. The default
  limit is 128 and the maximum is 256. Invalid requests return 400, an
  evicted forward cursor or upper bound returns 410 and unavailable storage
  returns 503.
- `GET /api/venues/l3` returns `symbols`, public `sources` status and the
  selected `book`. Omit the symbol for the first configured market or the
  first placeholder when no sources are configured. Globally disabled L3
  returns empty lists and a null book. Use an exact ID from `symbols`, e.g.
  `?symbol=tBTCF0%3AUSTF0` or `?symbol=BINANCE%3ABTCUSDT`. Unknown IDs return 400.
- Each source includes `venue`, `market`, `symbol`, `source` (R0, MBO_BRIDGE
  or L4_NODE), sequence, engine, state, reset and checksum counts, local
  update and expiry times and an error code. Checksum counts apply to R0.
  No endpoints or provider messages are exposed. Missing feeds report
  DISCONNECTED with NEEDS_PROVIDER or NEEDS_NODE. Invalid settings report
  INVALID_CONFIG. Only the selected LIVE book has orders. A syncing, stale
  or disconnected book has null orders. Keep order IDs as strings.

See [recording and replay](STREAMING.md#recording-and-replaying-l2) and
[individual orders](STREAMING.md#individual-orders-l3) and [optional sources](STREAMING.md#optional-order-sources).

## L3 recording and playback

- `GET /api/venues/l3/history` lists retained L3 markets, independently
  of current subscriptions. The envelope and state codes follow L2 history.
  Bitfinex IDs retain the raw symbol, e.g. `tBTCF0:USTF0`. Other IDs contain
  the venue prefix, e.g. `BYBIT:BTCUSDT`. Use the complete ID verbatim and
  URL-encode it once. The L3 catalog's `unit` identifies the venue.
- `GET /api/venues/l3/replay?instrument=tBTCF0%3AUSTF0&limit=32` reads a
  chronological page. The default and maximum are 64 frames. Pin the
  catalog's `lastId` as `end` and continue with `after` equal to the last
  returned frame ID. Use `before` for a preceding page or `at` for a UTC
  millisecond seek. These cursors are mutually exclusive. Error codes match
  L2 replay. Both replay routes support gzip content negotiation.
- A frame has a durable `id`, local availability time `at`, feed `sequence`,
  `kind`, `change` and `orders`. A snapshot has null change. An update contains
  a single order with decimal-string ID, side, price and absolute quantity.
  Zero quantity means removed. Both kinds return reconstructed `orders.bids`
  and `orders.asks`, up to 100 per side. A gap has null orders and change.
  A restart marker can have a null sequence. Use frame IDs for ordering.
  Bitfinex sequences include heartbeats and checksums. MBO heartbeats
  repeat the sequence. Node frames are block-end snapshots, with block
  height as sequence. Inactive heights can be skipped. Sequences may restart
  after a reconnect.

See [recording and replaying L3](STREAMING.md#recording-and-replaying-l3).
