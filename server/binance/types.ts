import type { Candle } from '../../handoff/types.ts'

export interface BinanceSymbol {
  symbol: string
  baseAsset: string
  quoteAsset: string
  contractType: string
  status: string
}

export interface BinanceExchangeInfo {
  symbols: BinanceSymbol[]
}

export interface BinanceTicker {
  symbol: string
  lastPrice: string
  priceChangePercent: string
  quoteVolume: string
}

export interface MarketCandle extends Candle {
  closeTime: number
  quoteVolume: number
  tradeCount?: number
}

export type RawKline = [
  number, string, string, string, string, string, number,
  string, number, string, string, string,
]
