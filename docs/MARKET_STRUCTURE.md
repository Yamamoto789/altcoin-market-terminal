# Binance Market-Structure Data

This module is descriptive. It explains whether price recovery is accompanied by
leverage, funding, liquidations, or taker flow; it is not a composite Alpha score.

The evaluation clock is the observation time. The price window ends at the latest
available closed candle. A gap in that window prevents a complete classification.
Cross-symbol taker totals use USDT quote amounts from 96 consecutive bars. The
legacy cross-symbol base totals are null. Per-symbol base amounts remain available.

The liquidation stream reconnects after 120 seconds without valid messages
(`BINANCE_LIQUIDATION_SILENCE_MS`). Coverage ends at the last confirmed observation.
A quiet market can therefore produce a conservative gap in coverage.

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

## Deterministic explanatory states

The state engine evaluates one configurable closed-data window (default 4h) and
publishes one of these descriptive labels:

- `RISK_REBUILD`: price and OI rise, funding remains controlled, and taker flow is
  buy-aggressive.
- `SHORT_COVERING`: price rises while OI contracts; observed short-liquidation
  intensity is included as additional evidence where available.
- `LEVERAGED_CHASE`: price rises, OI rises sharply, and funding is elevated or
  materially increasing.
- `FAILED_RECOVERY`: price is weak/declining while OI rises and taker flow is
  sell-aggressive.
- `NEUTRAL`: critical inputs are usable but no stronger definition matches.
- `INCOMPLETE`: price, OI, funding-rate, or taker-flow inputs are missing or stale.

These labels are not validated trading signals. Rule order, reason codes, raw
metrics, timestamps, missing/stale fields, coverage, and thresholds are returned
with every classification. `confidence` means **data completeness only**; it is
not direction probability, expected return, trade confidence, or Alpha strength.

### Alignment and missing-data rules

- Price and OI changes compare point-in-time observations over the configured 4h
  window. A baseline must be no more than 20m before its target timestamp.
- Funding selects only observations with `knownAt <= evaluatedAt`; future funding
  values are never backfilled. Funding change compares with the preceding known
  funding observation.
- Price, OI, and taker inputs become stale after 30m by default. Funding becomes
  stale after 9h, accommodating an ordinary 8h funding interval.
- Liquidation coverage is `FULL`, `PARTIAL`, or `NONE`. Full-window metrics are
  `null` unless capture covered the whole window. Separate observed metrics retain
  genuine partial-window values. A complete captured window with no events is a
  real zero; absent history is `null`.
- WebSocket coverage is persisted as explicit connection intervals. Restarts and
  disconnects cannot silently turn an uncovered gap into a zero-liquidation window.
- Liquidation intensity is short-liquidation notional divided by observed closed-
  candle quote volume. The default elevated threshold is 0.1%; it is cross-asset
  interpretable and does not depend on an arbitrary absolute USD cutoff.

### Conservative defaults

The default 4h thresholds are price up `>= 1%`, weak price `<= 0.25%`, OI up
`>= 1%`, sharply up `>= 3%`, and down `<= -1%`. Controlled funding is
`abs(rate) <= 0.0005`; elevated funding is `>= 0.001`; a funding increase is
elevated at `>= 0.0002`. Taker imbalance thresholds are `>= 0.05` for buy
aggression and `<= -0.05` for sell aggression. All values are configurable via
the documented `STRUCTURE_*` environment variables. They are conservative,
economically interpretable starting values and were not tuned against future
returns.

## Collection

The centralized collector ranks the current universe by 24h quote volume and covers
a configurable bounded subset (default 100). OI refreshes every 5m, current funding
every 30s, and funding history every 30m. REST concurrency is bounded. Liquidation
WebSocket reconnect uses exponential backoff and does not block the REST monitor.

## API and verification

- `GET /api/market-structure` — cached market summary, counts, thresholds,
  coverage, and current symbol states.
- `GET /api/market-structure/status`
- `GET /api/market-structure/:symbol` — cached raw inputs plus the current state.

```bash
npm run test:market-structure
npm run test:market-structure-state
npm run smoke:market-structure
```
