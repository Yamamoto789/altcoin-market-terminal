import type { BinanceExchangeInfo, BinanceSymbol } from './types.ts'

export const DEFAULT_EXCLUDED = new Set([
  'BTCUSDT', 'ETHUSDT',
  'USDCUSDT', 'USDPUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'BUSDUSDT', 'DAIUSDT',
  'BTCDOMUSDT', 'DEFIUSDT', 'ALLUSDT', 'PAXGUSDT', 'XAUUSDT', 'XAGUSDT', 'TSLAUSDT', 'BLUEBIRDUSDT',
])

// Archive rows can predate the exchange metadata field. Apply the explicit
// exclusion list to those, and reject known non-coin underlyings in live data.
export function isAltcoin(instrument: BinanceSymbol): boolean {
  return !DEFAULT_EXCLUDED.has(instrument.symbol) &&
    (instrument.underlyingType === undefined || instrument.underlyingType === 'COIN')
}

export function discoverUniverse(info: BinanceExchangeInfo, configuredExcluded: string[]) {
  const active = info.symbols.filter((symbol) =>
    symbol.contractType === 'PERPETUAL' && symbol.quoteAsset === 'USDT' && symbol.status === 'TRADING',
  )
  const bySymbol = new Map(active.map((symbol) => [symbol.symbol, symbol]))
  const exclusions = new Set(configuredExcluded)
  const ranking = active.filter((symbol) => isAltcoin(symbol) && !exclusions.has(symbol.symbol))
  const benchmarks = ['BTCUSDT', 'ETHUSDT'].map((symbol) => bySymbol.get(symbol)).filter((symbol): symbol is BinanceSymbol => Boolean(symbol))
  return { active, ranking, benchmarks, requested: [...new Map([...ranking, ...benchmarks].map((symbol) => [symbol.symbol, symbol])).values()] }
}
