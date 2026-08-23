# Normalized Multi-Exchange Domain

The shared venue domain covers public monitoring and research data only. It has no
order placement, cancellation, position, wallet, or authenticated-account method.

## Adapter contract

Every adapter implements the same methods:

```text
getInstruments()
getTicker()
getTopOfBook()
getFunding()
getOpenInterest()
getMarkPrice()
getIndexPrice()
getDepth()
health()
```

Every method returns `SUPPORTED` with normalized data or `UNSUPPORTED` with an
explicit reason. A venue-level capability means the venue supports that data for
at least one instrument type; instrument-specific calls still return
`UNSUPPORTED` where appropriate—for example funding and OI on spot.

## Supported market types

| Venue | Spot | Perpetual | Dated future |
|---|---|---|---|
| Binance | Supported | Supported | Supported |
| OKX | Supported | Supported | Supported |
| Bybit | Supported | Supported | Supported |
| Hyperliquid | Supported | Supported | Unsupported |

The normalized domain therefore supports Perp ↔ Perp across all four venues and
can represent Binance Spot ↔ Perp and Binance Delivery Future ↔ Perp without
inventing synthetic instruments.

## Instrument normalization

Each instrument preserves:

- venue and venue symbol;
- canonical base, quote, and settlement asset;
- `SPOT`, `PERPETUAL`, or `FUTURE` market type;
- `SPOT`, `LINEAR`, or `INVERSE` contract type;
- explicit contract multiplier and whether it is denominated in base or quote;
- tick size and quantity step;
- quantity unit (`BASE`, `QUOTE`, or `CONTRACTS`);
- funding interval when the response proves it, otherwise `null`;
- expiry timestamp for dated futures;
- index symbol and source-specific metadata.

The adapter never assumes all multipliers equal 1. For example, Binance COIN-M
`contractSize` and OKX `ctVal`/`ctValCcy` remain explicit. Bybit inverse contract
multiplier remains `null` because the instrument response does not expose an
equivalent scalar field.

## Market-data units

- Tickers preserve the source volume unit and quote volume separately.
- OI exposes raw value/unit plus normalized contracts, base, and quote fields only
  where the official response or explicit contract multiplier supports them.
- Depth levels retain their quantity unit; later execution estimates must not mix
  base quantity with contracts.
- Funding rates are decimal rates. Funding timestamp, next timestamp, and interval
  remain separate; no global 8h assumption exists.
- Mark and index are separate reference-price records and are never substituted for
  executable bid/ask.

## Shared HTTP boundary

All adapters use one injectable JSON transport with bounded timeout/retry behavior.
Deterministic tests replace the transport with official-schema fixtures, avoiding
Internet dependence in `npm run verify`. One venue adapter does not import or call
another venue adapter.

## Official public contracts

- [Binance USD-M Futures market data](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api)
- [Binance Spot market data](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints)
- [OKX API v5](https://www.okx.com/docs-v5/en/)
- [Bybit v5 market API](https://bybit-exchange.github.io/docs/v5/market/instrument)
- [Hyperliquid info endpoint](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)

## Verification

```bash
npm run test:venues
npm run smoke:venues
```

The deterministic suite verifies field/unit mapping, non-unit contract
multipliers, variable funding intervals, spot/future support, explicit unsupported
results, depth, reference prices, and health.

The 2026-08-24 public-data smoke passed for all four venues. It loaded 4,583
Binance, 2,006 OKX, 1,414 Bybit, and 558 Hyperliquid instruments, then verified one
BTC perpetual per venue with executable bid/ask, funding, OI, mark, index, 20 depth
levels per side, and `CONNECTED` health. Counts are a time-specific observation,
not a stable product guarantee.
