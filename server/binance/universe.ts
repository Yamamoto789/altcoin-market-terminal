import type { BinanceExchangeInfo, BinanceSymbol } from './types.ts'

const DEFAULT_EXCLUDED = new Set([
  'BTCUSDT', 'ETHUSDT',
  'USDCUSDT', 'USDPUSDT', 'TUSDUSDT', 'FDUSDUSDT', 'BUSDUSDT', 'DAIUSDT',
  'BTCDOMUSDT', 'DEFIUSDT', 'BLUEBIRDUSDT',
])

export function discoverUniverse(info: BinanceExchangeInfo, configuredExcluded: string[]) {
  const active = info.symbols.filter((symbol) =>
    symbol.contractType === 'PERPETUAL' && symbol.quoteAsset === 'USDT' && symbol.status === 'TRADING',
  )
  const bySymbol = new Map(active.map((symbol) => [symbol.symbol, symbol]))
  const exclusions = new Set([...DEFAULT_EXCLUDED, ...configuredExcluded])
  const ranking = active.filter((symbol) => !exclusions.has(symbol.symbol))
  const benchmarks = ['BTCUSDT', 'ETHUSDT'].map((symbol) => bySymbol.get(symbol)).filter((symbol): symbol is BinanceSymbol => Boolean(symbol))
  return { active, ranking, benchmarks, requested: [...new Map([...ranking, ...benchmarks].map((symbol) => [symbol.symbol, symbol])).values()] }
}
