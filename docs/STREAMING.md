# Multi-Venue Streaming

## Scope

The backend uses REST for instrument discovery and slower ticker, funding, open
interest, mark/index, and depth refreshes. Public WebSocket streams are used for
rapid top-of-book changes. Read-only API requests return cached state and never
trigger an exchange-wide recomputation.

The default tracked base is `BTC`. Set `VENUE_TRACKED_BASES=BTC,ETH` to extend it.
`VENUE_REST_POLL_MS` controls the REST cadence and is clamped to a minimum of five
seconds.

## Public protocols

- Binance USD-M Futures: `wss://fstream.binance.com/ws`, subscribing to
  `<symbol>@bookTicker`.
- OKX: `wss://ws.okx.com:8443/ws/v5/public`, subscribing to the `tickers` channel;
  idle connections use text `ping`/`pong`.
- Bybit linear derivatives: `wss://stream.bybit.com/v5/public/linear`, subscribing
  to `tickers.<symbol>`; application heartbeat uses `{"op":"ping"}`.
- Hyperliquid: `wss://api.hyperliquid.xyz/ws`, subscribing to `bbo`; application
  heartbeat uses `{"method":"ping"}`.

Protocol references are the official
[Binance WebSocket market streams](https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams),
[OKX API guide](https://www.okx.com/docs-v5/en/),
[Bybit WebSocket connection guide](https://bybit-exchange.github.io/docs/v5/ws/connect),
[Bybit ticker stream](https://bybit-exchange.github.io/docs/v5/websocket/public/ticker),
[Hyperliquid subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions),
and [Hyperliquid heartbeat guide](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/timeouts-and-heartbeats).

## Resilience and health

Each venue owns an independent connection and REST failure boundary. A closed
connection reconnects with bounded exponential backoff and restores its full
subscription set. Heartbeats, last-message time, last successful parsed quote,
failure count, and reconnect attempt are tracked per venue. Shutdown cancels all
timers before closing sockets, so normal closure cannot schedule another reconnect.

Health states have explicit semantics:

- `CONNECTED`: a parsed top-of-book update is inside the freshness window.
- `DEGRADED`: the socket has not produced a usable quote yet, or REST refresh failed.
- `STALE`: the last usable quote is older than the configured freshness window.
- `DISCONNECTED`: the manager/stream is stopped or waiting to reconnect.
- `UNSUPPORTED`: no stream protocol exists for the venue.

Health transitions are persisted only when their signature changes, preventing a
high-frequency quote stream from creating a high-frequency health-write workload.
OKX control-message IDs are alphanumeric (`topbook`), matching its current public
WebSocket validation rules.

## Verification

- `npm run test:venue-feeds` is deterministic and offline. It covers all four
  parsers, reconnect/backoff, restored subscriptions, staleness, graceful shutdown,
  and isolation of a failed venue.
- `npm run smoke:venue-feeds` is an explicit public-network smoke test and is not
  part of deterministic `npm run verify`.
