# Binance Market-Structure Data

This module is descriptive. It explains whether price recovery is accompanied by
leverage, funding, liquidations, or taker flow; it is not a composite Alpha score.

## Official sources and coverage

- OI: `/futures/data/openInterestHist`, 15m period, latest one month available.
- Funding history: `/fapi/v1/fundingRate`; `fundingTime` is the historical
  information time and no future value is forward-filled.
- Current funding/mark/index: `/fapi/v1/premiumIndex`; current values use receipt
  time as `knownAt`. `/fapi/v1/fundingInfo` supplies adjusted interval/cap/floor
  only where Binance publishes an adjustment; unknown intervals remain `null`.
- Liquidations: official `!forceOrder@arr` live stream. Binance publishes only the
  latest liquidation per symbol per 1000ms. Since the 2026 UM/CM merge, the
  collector accepts only `st=1` USD-M frames. There is no fabricated backfill;
  `liquidationCoverageFrom` records when local capture began.
- Taker flow: official closed-kline taker-buy base volume. The backend does not
  download raw aggTrades across the universe.

Every observation distinguishes exchange timestamp, interval boundaries where
applicable, `knownAt`, and `ingestedAt`. Missing values are `null`.

## Collection

The centralized collector ranks the current universe by 24h quote volume and covers
a configurable bounded subset (default 100). OI refreshes every 5m, current funding
every 30s, and funding history every 30m. REST concurrency is bounded. Liquidation
WebSocket reconnect uses exponential backoff and does not block the REST monitor.

## API and verification

- `GET /api/market-structure/status`
- `GET /api/market-structure/:symbol`

```bash
npm run test:market-structure
npm run smoke:market-structure
```
