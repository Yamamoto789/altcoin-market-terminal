# Multi-Venue Streaming

## Browser recording

The [Pages demo](https://yamamoto789.github.io/altcoin-market-terminal/?lang=en#/books)
opens one selected L2 feed (BTC, ETH or SOL perpetual on Binance, OKX, Bybit
or Hyperliquid) and one selected L3 feed (Bitfinex BTC or ETH, spot or
perpetual). The two feeds run independently of the overview ticker. No
credentials or node URLs are accepted by the static site. Other L3 sources
stay disconnected. Access to public feeds depends on the visitor’s network.

Use `#/books?view=l3`, `#/books?view=l2-replay` or `#/books?view=l3-replay`
to enter a tab directly. Both selected books record accepted revisions while
the page is visible, including during playback. Hide or leave the page to
disconnect. Pause recording to keep watching without extending the archive.
After a gap, playback displays the interruption and skips the offline interval.
Reload the replay window to include newer data. No history is downloaded.

The browser retains up to 8 MiB of serialized frames for each level across all
markets. L2 stores the displayed depth. L3 saves checkpoints and changes with
the full retained tail. Blocks seal each second or after 128 revisions and
expire oldest first. IndexedDB overhead is additional. Clearing site data removes
the archive, and an abrupt close may lose the last uncommitted block.
If storage or the writer lock is unavailable (including another tab holding it),
the current tab uses memory only. The server archives below are separate.

## Scope

The backend uses REST for instrument discovery and slower ticker, funding, open
interest and mark/index refreshes. Top-of-book and L2 updates use separate public
WebSocket connections. The [L2 book](#incremental-l2-depth) publishes its own
synchronization state independently of the ticker connection. Read-only API requests return cached state and never
trigger an exchange-wide recomputation.

The default tracked base is `BTC`. Set `VENUE_TRACKED_BASES=BTC,ETH` to extend it.
`VENUE_REST_POLL_MS` controls the REST cadence and is clamped to a minimum of five
seconds.

## Public protocols

- Binance USD-M Futures: `wss://fstream.binance.com/public/stream`, subscribing to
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

## Incremental L2 depth

Open **Venue Health → L2 Order Book** on the backend-connected terminal.
Choose a tracked instrument. The panel reads one cached book each second and
shows the best 20 levels per side, spread and cumulative size in the displayed
unit. OKX swap size is in contracts. The public browser-only demo has no backend
subscription. The server applies every received change independently of UI polls.

| Feed | Initialization and continuity | Internal levels per side |
| --- | --- | ---: |
| [Binance USD-M](https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams/How-to-manage-a-local-order-book-correctly) | Buffer `@depth`, load the REST seed, bridge its ID with the first covering update and check `pu` thereafter. Rebuild if the requested window reaches an unknown tail. | 1,000 |
| [OKX](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-ws-order-book-channel) | Start with a `books` snapshot and require `prevSeqId` continuity. Accept linked maintenance resets. An empty same-ID message does not refresh the prices. The checksum field is deprecated. | 400 |
| [Bybit linear](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook) | Replace on `orderbook.50` snapshots and restart ID 1. As a conservative local policy, resubscribe on skipped update IDs or decreasing cross-sequences. | 50 |
| [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions) | Start with `l2.s`, decode plain or raw-DEFLATE diffs, resolve removals against the previous book, then apply price updates. Use time and index validation because this channel has no predecessor ID. | 20 |

Each instrument has an independent Rust/Wasm book, or the TypeScript implementation
in source-only mode. Each change contains an absolute size. Zero removes the price.
A fresh snapshot replaces both sides. The scanner uses the best prices from the
same revision as the depth. A separate ticker stream can supply an indicative
quote when the depth is unavailable. The scanner re-evaluates on its next cycle.

- `SYNCING` waits for a valid snapshot or the Binance bridge. `LIVE` exposes the
  latest elapsed revision. `WAITING` holds a future revision until its timestamp.
  `STALE` and `DISCONNECTED` expose no depth. The API reports the latest source
  time separately from the published time.
- At most 256 future revisions per book are retained. Binance bootstrap accepts
  up to 256 messages or 65,536 level changes. A broken sequence, invalid level,
  empty side, locked or crossed book, overflow, or connection error clears the
  affected group of at most 20 instruments and reconnects with backoff. The
  previous socket and pending HTTP replies cannot seed its replacement.
- `VENUE_L2_STALE_MS` defaults to 5,000. A source lead over five seconds resets
  the group. `VENUE_L2_ENABLED=false` selects REST polling globally. Binance and
  Bybit instruments outside the configured linear derivatives channels use REST.
  `HYPERLIQUID_L2_MODE=snapshot` selects the WebSocket `l2Book` snapshot channel.
- Monitor `collection.l2` in `GET /api/system/operations` for engine, state,
  applied count, resets and the latest error. The live book and the rolling archive have separate lifetimes.

Run `npm run test:l2` offline for synchronization, time skew and scanner behavior.
After `npm run build:core`, run `npm run test:l2-book` for differential tests.
For a public-network check, `npm run smoke:l2 -- --reconnect` disconnects each
test socket once and verifies fresh, sorted BTC books after resubscription.
`npm run smoke:opportunities` exercises discovery and the full scanner.

## Recording and replaying L2

The backend records each validated, publishable WebSocket revision of tracked
L2 instruments, even with no UI open. The default window is 20 prices per side.
Recording starts when the backend synchronizes a book. There is no exchange
backfill, REST history, synthetic fill or reconstruction beyond that window.

**Venue Health → L2 Replay** shows the available UTC window and quantity unit.
Select an instrument and use the slider, Previous, Next or Play at 0.25–16×.
The window stays fixed while new frames arrive. Reload it to include newer
recordings or recover from eviction. The slider seeks to the latest frame
available by the chosen time. Single stepping distinguishes revisions sharing
one millisecond. Fast playback can coalesce display updates. Every saved
revision remains available individually until eviction.

- The exchange timestamp and local availability time are distinct. A future
  revision stays buffered until its time arrives. Invalidated buffers and
  unbridged Binance seeds are excluded. Expiration, disconnects and shutdown
  emit gap frames with no depth. After an unclean exit the next writer marks
  the boundary at the last durable frame. The player never invents quotes
  between sessions. Replay has no input to scans, alerts or live venue health.
- Set `VENUE_L2_RECORD=false` to retain access to existing history with writes
  off. Disabling L2 also stops the recorder. No persistent archive is available
  if the primary database fails to initialize. An in-memory database uses
  in-memory history.
- The sidecar is `DATABASE_PATH` with `.l2.sqlite` appended. Use a single writer.
  The primary database backup does not include it. Close the backend before
  copying it separately. Independent little-endian Float64 frames preserve
  prices and sizes. A transaction runs every 250 ms or 128 frames. A crash can
  lose the pending batch. Normal shutdown flushes it.
- `VENUE_L2_ARCHIVE_MIB` sets the SQLite page budget (4–16384, default 256).
  At 90% usage the writer evicts batches of 1,024 oldest frames across markets.
  Storage duration depends on traffic. WAL and shared memory need extra space.
  Lowering the limit on an existing database does not shrink allocated pages.
  `STORAGE_MIN_FREE_BYTES` defaults to 2 GiB and is checked every ten seconds
  while writing. A write error or low space stops recording until restart.
  Check the history status and restore space before restarting. Live feeds
  continue independently.
- Run `npm run test:books` offline. The public `npm run smoke:l2 -- --reconnect`
  also closes and reopens a temporary archive for each venue and compares every
  recorded level, source time, sequence and gap.

## Individual orders (L3)

**Venue Health → L3 Orders** shows the state of each market. Bitfinex uses a public
[Bitfinex R0 WebSocket](https://docs.bitfinex.com/reference/ws-public-raw-books).
It defaults to the BTC perpetual `tBTCF0:USTF0`. Set
`BITFINEX_L3_SYMBOLS=tBTCF0:USTF0,tBTCUSD` to include BTC/USD spot. Up to four
distinct symbols get independent connections. Set `VENUE_L3_ENABLED=false` to
disable all L3 subscriptions. The cross-venue scanner and L2 feeds continue independently.

The Bitfinex feed subscribes to 100 orders per side, applies absolute sizes and removes
orders by ID on zero price. The UI polls the resulting book once per second.
Order IDs travel as decimal strings and use unsigned 64-bit storage in Wasm.
At a price the initial snapshot order and subsequent local arrivals determine
display order. Size increases and price changes requeue an order. Size reductions
preserve its place. Exchange queue priority and the cause of a removal are unknown.

Each Bitfinex connection validates the subscription, sequence and
[CRC32](https://docs.bitfinex.com/docs/ws-websocket-checksum) over up to 25
orders per side, sorting equal prices by numeric ID for checksums. A mismatch,
invalid book, missing heartbeat or disconnection clears orders until a fresh
snapshot. Run `npm run test:l3-book` after building Wasm for parity tests.
`npm run smoke:l3 -- --reconnect` checks BTC spot and perpetual raw books
against public data. Neither smoke test requires an account or credentials.

## Optional order sources

Binance, OKX, Bybit and Hyperliquid start **Disconnected**. An empty URL makes
no connection and produces no history. Public aggregated depth and trades
never create simulated orders. Enable a venue by supplying its URL in the
backend environment and restarting the backend. Each market uses one socket.
Use `wss://` remotely or `ws://` on localhost, 127.0.0.1 or [::1]. URLs with
user information or fragments are rejected. Keep credentials in your adapter.
Only relay and record data you have permission to use. Review access to your
backend before connecting a licensed feed. Anyone with access to these API
routes can see the live and recorded orders.

| Venue | Server variable | Symbols variable | Default |
| --- | --- | --- | --- |
| Binance | `BINANCE_MBO_WS_URL` | `BINANCE_L3_SYMBOLS` | `BTCUSDT` |
| OKX | `OKX_MBO_WS_URL` | `OKX_L3_SYMBOLS` | `BTC-USDT-SWAP` |
| Bybit | `BYBIT_MBO_WS_URL` | `BYBIT_L3_SYMBOLS` | `BTCUSDT` |
| Hyperliquid | `HYPERLIQUID_L4_WS_URL` | `HYPERLIQUID_L3_SYMBOLS` | `BTC` |

Supply one to four case-sensitive symbols separated by commas per venue.
The source must deliver a valid snapshot before the book becomes LIVE.
A validation error, lost connection or 30 seconds without data clears the
book. Reconnection starts from a fresh snapshot. A quiet node can time out
when no blocks are forwarded. Freshness measures local reception. The
operator must check that the upstream source is current and complete.

### Authorized MBO adapter

For Binance, OKX and Bybit, connect an authorized order-level provider via
an adapter that implements the following project protocol. The public
[Binance](https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams/Diff-Book-Depth-Streams),
[OKX](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-ws-order-book-channel)
and [Bybit](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook)
depth channels do not identify individual resting orders. Private account
order updates do not represent the full market either.

The backend sends one JSON text message on open.

```json
{"op":"subscribe","channel":"mbo","venue":"BINANCE","symbol":"BTCUSDT"}
```

The adapter sends each line below in its own WebSocket text message.
This synthetic example replaces the book, adds an order, reports liveness
and removes that order.

```jsonl
{"channel":"mbo","venue":"BINANCE","symbol":"BTCUSDT","type":"snapshot","sequence":10,"orders":[{"id":"1","side":"bid","price":100,"quantity":2},{"id":"2","side":"ask","price":102,"quantity":3}]}
{"channel":"mbo","venue":"BINANCE","symbol":"BTCUSDT","type":"update","sequence":11,"orders":[{"id":"3","side":"bid","price":101,"quantity":1}]}
{"channel":"mbo","venue":"BINANCE","symbol":"BTCUSDT","type":"heartbeat","sequence":11}
{"channel":"mbo","venue":"BINANCE","symbol":"BTCUSDT","type":"update","sequence":12,"orders":[{"id":"3","side":"bid","price":0,"quantity":0}]}
```

Use exactly these fields. Match the subscribed venue and symbol. Use decimal
strings for unique nonzero unsigned 64-bit IDs without leading zeros.
Each snapshot establishes a nonnegative safe integer sequence and 1–512
orders per side in queue order. Each update advances the sequence by one
and carries one absolute order. A known ID keeps its side. Only deletion
uses zero for both price and quantity. A heartbeat repeats the sequence
without an orders field. Keep each frame within 262,144 characters.
A crossed or one-sided book invalidates the session. The provider must
resynchronize after upstream data loss. The adapter must never hide a gap
by simply renumbering subsequent updates.

### Hyperliquid node

The [optional node deployment guide](../deploy/hyperliquid/README.md) covers
host checks, packaging, installation, activation and verification. Run
`bash deploy/hyperliquid/test-offline.sh` to check the scripts without
network access. The terminal and CI do not activate a node.

Use the [order_book_server](https://github.com/hyperliquid-dex/order_book_server)
WebSocket, for example `HYPERLIQUID_L4_WS_URL=ws://127.0.0.1:8000/ws` for a
local instance. The [public subscriptions](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions)
do not expose this node channel. The backend subscribes to `l4Book` for
the configured coin. It tracks up to 250,000 orders per coin in memory,
applies status and book changes together, and honors `insertBefore`.
Per-coin block heights increase but may skip inactive blocks. This does
not prove that every intervening block was received. The live window and
archive contain up to 100 orders per side at the end of each received block
with book changes. Intra-block states and wallet addresses are not saved.

Run `npm run test:order-sources` for synthetic offline tests. Run
`npm run smoke:order-sources` with server variables exported to check
configured feeds. The latter waits up to 45 seconds for two revisions and
checks replay and disconnection using in-memory SQLite. Unconfigured
sources are skipped. Invalid configuration or a failed check exits nonzero.

## Recording and replaying L3

**Venue Health → L3 Replay** plays locally captured R0, MBO and node history.
External market IDs include their venue, e.g. `BINANCE:BTCUSDT` and
`BYBIT:BTCUSDT`. Existing Bitfinex IDs remain unchanged.
Choose a market and seek in UTC, step through individual changes, or play at
0.25–16×. The player highlights the updated ID if it is in the displayed book.
A removal shows its ID even when the row is gone. Public data does not tell
us whether that order traded or was cancelled. Fast playback may combine
display refreshes. Step mode exposes each saved change, including those in
the same millisecond. Reload the window to include newer history.

The recorder starts with the backend, independently of UI polling. Bitfinex data
arriving ahead of subscription confirmation is held for at most 64 messages
and 256 Ki characters. Only a matching market and channel release the data.
The recorded time is local availability, including any delay for that check.
The stream records accepted snapshots and order changes. Heartbeats and
checksum messages do not change orders. A failed validation, socket loss,
timeout or clean stop ends the current book with a gap. A new recording
session also marks an interrupted previous session at its last saved time.
No frames are backfilled from before capture.

- The dedicated database is `DATABASE_PATH` plus `.l3.sqlite`. With persistent
  storage, the L2 and L3 page budgets default to 256 MiB each (512 MiB total,
  excluding SQLite WAL, shared memory and the primary database). Set
  `VENUE_L3_ARCHIVE_MIB` to 4–16384. The oldest data rolls off as space
  fills. Retention time depends on traffic across all selected markets.
- `VENUE_L3_RECORD=false` stops new writes while keeping playback available.
  `VENUE_L3_ENABLED=false` also stops live subscriptions. Both preserve
  existing history. Recording state appears in the replay panel. Check
  `STORAGE_MIN_FREE_BYTES` and restore free space before restarting after
  LOW_SPACE. The L3 file needs a separate backup while the backend is stopped.
- Changes preserve 64-bit IDs and binary64 prices and sizes. A full checkpoint
  stores the engine's ordered sides, including orders beyond the UI window.
  Every seek starts at a snapshot, checkpoint or gap. A separate replay
  engine applies later changes without touching live quotes or scanner state.
  Writes are batched, so an abrupt exit may lose the pending batch.
- Run `npm run test:books` for integration and `npm run test:order-archive`
  for storage checks. The public `npm run smoke:l3 -- --reconnect` compares
  every saved book against an independent sequential TypeScript reconstruction
  after closing and reopening a temporary database.
