# Opportunity Scanner

The arbitrage module is a read-only opportunity scanner, not an execution bot. It
never places, cancels, or coordinates orders and requires no trading credentials.
Its rows are calculations from cached public market data, not guaranteed profit.

## Cross-exchange rows

Each same-unit perpetual pair contains:

- explicit buy venue/ask and sell venue/bid;
- raw basis and top-of-book gross edge;
- per-leg taker fees with configuration source;
- bounded order-book VWAP and slippage at each configured notional;
- available depth/capacity without extrapolation;
- net edge after both fees and both modeled slippage legs;
- funding rates, next timestamps, differential, and window mismatch;
- quote/depth freshness, quality, and risk flags.

The default depth tiers are `$1k,$5k,$10k,$25k,$50k,$100k`; the default decision
notional is `$10k`. Set `OPPORTUNITY_NOTIONALS_USD` and
`OPPORTUNITY_TARGET_NOTIONAL_USD` to override them. Depth older than 90 seconds is
blocking by default (`OPPORTUNITY_MAX_DEPTH_AGE_MS`).

## Fees and classification

Public headline fees can differ by account tier, product, and promotions, so the
backend does not fabricate defaults. Configure taker fees in basis points:

- `VENUE_TAKER_FEE_BPS_BINANCE`
- `VENUE_TAKER_FEE_BPS_OKX`
- `VENUE_TAKER_FEE_BPS_BYBIT`
- `VENUE_TAKER_FEE_BPS_HYPERLIQUID`

Without both leg fees, fee and net edge remain `null`, risk includes `FEE_UNKNOWN`,
and classification is `THEORETICAL`. A cross-exchange row is `ACTIONABLE` only when
both bid/ask legs are fresh and time-aligned, quote/settle units match, both depth
snapshots are fresh and sufficient at the decision notional, both fees are explicit,
and net edge exceeds `OPPORTUNITY_MIN_NET_EDGE_PCT` (default `0`). `ACTIONABLE`
means executable-quality inputs, not guaranteed execution or convergence.

Funding rows remain `THEORETICAL` because exit/convergence cost is not modeled.
Venue-to-median basis rows also remain `THEORETICAL` because the median reference is
not itself an executable leg. These limitations are explicit risk flags.

## API, persistence, and verification

- `GET /api/arbitrage/CROSS_EXCHANGE`
- `GET /api/arbitrage/FUNDING`
- `GET /api/arbitrage/BASIS`
- `GET /api/opportunities/status`

A background service recomputes from cached snapshots once per second; GET requests
do not call exchanges. Changed rows are persisted in `opportunity_snapshots`.

- `npm run test:opportunities` is deterministic and offline.
- `npm run smoke:opportunities` validates public live data while deliberately
  leaving fees unknown; it never asserts that a market opportunity exists.
