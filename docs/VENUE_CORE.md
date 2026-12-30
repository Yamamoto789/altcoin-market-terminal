# Venue Core

Rust processes venue quotes, order books and opportunity prices inside the server.
TypeScript keeps the network, the timers and every decision about whether a number
can be trusted. The TypeScript implementation of each Rust kernel stays in the
repository as the reference and the fallback.

## What runs where

| Stage | Rust (`rust/market-core/src/venues/`) | TypeScript |
| --- | --- | --- |
| Streaming quotes | `feed.rs`: bounded queue, decoding of the four wire formats, per-side merge, future-timestamp check, last usable quote | `resilientStream.ts`: socket, heartbeat, reconnect, health state |
| Order books | `book.rs`: decoding of depth responses, unit conversion, sorting | `*Adapter.ts`: request, sequence and time checks, error envelopes |
| Relative value | `scan.rs`: mids, fair values, executable spreads, basis, funding differentials | `relativeValue.ts`: identity, quality issues, freshness, confidence |
| Individual orders | `l3.rs` and `l3Book.ts` maintain u64 IDs, prices and sizes | `l3Stream.ts` verifies the channel, sequence and CRC32 |
| Opportunity scan | `scan.rs`: depth tiers, VWAP, slippage, fees, funding, round trips, net edges | `opportunityScanner.ts`: risk flags, eligibility, classification, ranking |

`json.rs` reads the text that the first two stages receive. The crate has no
external dependencies.

Instrument discovery and the REST parsers for tickers, funding, open interest and
mark/index prices are TypeScript only.

## Production path

1. A WebSocket message reaches `ResilientVenueStream`, which copies the frame into
   the queue of its `FeedProcessor`. Each connection owns one Wasm instance.
2. The queue drains once per event-loop turn. The merged quotes go to
   `MultiVenueFeedManager`.
3. `VenueDepthStream` synchronizes the L2 channels. One Rust/Wasm book per
   instrument applies snapshots and deltas. The TS reference implements the same
   price-level contract. Binance uses the REST depth decoder for the initial
   snapshot. REST polling remains available when streaming depth is disabled.
4. `OpportunityService` takes a feed snapshot, then calls
   `buildRelativeValueSnapshot` and `scanOpportunities`. Both send one batch of
   numbers to Rust and apply the guards to the result.

The bridge lives in `server/compute/`: `venueCore.ts` (instances and buffers),
`venueFeed.ts`, `venueBook.ts` and `venueMath.ts`.

## Backpressure

Each connection queues at most 512 frames or 1 MiB of text. When the queue is
full, the message handler drains it before it accepts the next frame. The handler
blocks the event loop meanwhile, so the socket is read more slowly. Memory in the
queue stays bounded and no frame is dropped. Dropping one would be wrong, because
Bybit sends deltas and a delta after a gap describes a different book.

- A frame longer than 262,144 characters fails the connection. It reconnects with
  the usual backoff.
- Snapshots, errors, socket closure, the stale timer and shutdown process queued
  frames first. The result is the same as handling every frame on arrival.
- The bound covers this queue. Data that Node or the operating system has already
  buffered for the socket is outside it.

## Exact semantics

Missing values stay `null`. They cross the boundary as `NaN` and are never
replaced by zero. Units, fees, freshness limits and the order of floating-point
operations match the TypeScript reference, and the parity suite compares results
exactly.

Rust declines input that it would not reproduce exactly, such as error envelopes,
hexadecimal number strings or JSON nested deeper than 64 levels. That frame or
response goes to the TypeScript parser, which returns the same result or error as
before. `deferredFrames` counts these frames.

If Wasm traps, the instance is discarded and replaced. A trap in a stream fails
that connection. A trap in a scan is reported as a failed calculation.

## Engine selection

`AMT_COMPUTE_ENGINE` selects the engine for the whole server.

| Value | Venue engine |
| --- | --- |
| `auto` (default) | Rust/Wasm, or TypeScript if `market_core.wasm` does not exist |
| `wasm` | Rust/Wasm, required |
| `native` | Rust/Wasm, required. The native addon has no venue kernels |
| `ts` | TypeScript |

A module that exists but lacks the venue functions stops the server at startup in
every mode except `ts`. Run `npm run build:core` to rebuild it.

## Operations

In `GET /api/system/operations`, `collection` reports `computeEngine` and one
`ingestion` entry per connection:

- `queuedFrames` and `maxQueuedFrames`: current and highest queue length.
- `receivedFrames` and `batches`: accepted frames and queue drains.
- `backpressureDrains`: drains forced by a full queue. A growing value means the
  event loop does not keep up with that venue.
- `deferredFrames`: frames decoded by TypeScript on behalf of Rust.

`opportunities.operations.computeEngine` reports the scanner engine.

## Verification

```sh
npm run build:core
npm run test:venue-core
npm run test:l2-book
npm run test:l2
npm run profile:venues
```

`test:venue-core` runs offline. It compares both engines on generated frames,
depth responses and markets, and covers queue limits, reconnects, trap recovery
and the path from socket message to opportunity.

`profile:venues` adds timings. These are the ranges of four runs on a developer
machine that was busy with other work (load average 28 to 42), so treat them as
rough:

| Workload | TypeScript | Rust/Wasm |
| --- | --- | --- |
| Binance frame | 1.1–1.6 µs | 1.1–1.6 µs |
| OKX frame | 1.8–3.2 µs | 1.8–3.3 µs |
| Bybit frame | 2.4–3.8 µs | 1.3–1.9 µs |
| Hyperliquid frame | 3.0–4.5 µs | 1.8–2.8 µs |
| Scan, 1 base, 3 feeds | 0.11–0.13 ms | 0.04–0.05 ms |
| Scan, 25 bases, 88 feeds | 2.1–3.8 ms | 1.0–1.3 ms |

Rust is faster for scans and for Bybit and Hyperliquid frames. Binance and OKX
frames take about the same time in both engines.

## Limitations

- [L2](STREAMING.md#incremental-l2-depth) is aggregated per price. Individual
  order identity cannot be reconstructed from those levels. The separate
  [L3 feed](STREAMING.md#individual-orders-l3) uses Bitfinex raw order IDs
  and optional [MBO adapters or a Hyperliquid node](STREAMING.md#optional-order-sources).
  Without a source, the market stays disconnected. R0 and MBO queue
  positions reflect local observation. Node snapshots reflect block ends. [Replay](STREAMING.md#recording-and-replaying-l2)
  covers the retained published window of each streamed L2 book. The
  [L3 archive](STREAMING.md#recording-and-replaying-l3) reuses the same order
  engine in a separate instance for each reconstruction session.
- The parity suite uses generated data. `npm run smoke:venue-feeds` checks the live
  venues and needs network access.
