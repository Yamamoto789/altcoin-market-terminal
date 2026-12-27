import type { Candle } from '../../handoff/types.ts'

export interface BinanceSymbol {
  symbol: string
  baseAsset: string
  quoteAsset: string
  contractType: string
  underlyingType?: string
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
  takerBuyQuote?: number
  tradeCount?: number
}

export type RawKline = [
  number, string, string, string, string, string, number,
  string, number, string, string, string,
]

export interface BinanceOpenInterestRow {
  symbol: string
  sumOpenInterest: string
  sumOpenInterestValue: string
  CMCCirculatingSupply?: string
  timestamp: number
}

export interface BinanceFundingRateRow {
  symbol: string
  fundingRate: string
  fundingTime: number
  markPrice?: string
  rateType?: 'Regular' | 'Special'
}

export interface BinancePremiumIndexRow {
  symbol: string
  markPrice: string
  indexPrice: string
  estimatedSettlePrice?: string
  lastFundingRate: string
  interestRate: string
  nextFundingTime: number
  time: number
}

export interface BinanceFundingInfoRow {
  symbol: string
  adjustedFundingRateCap: string
  adjustedFundingRateFloor: string
  fundingIntervalHours: number
  disclaimer?: boolean
}

export interface BinanceLiquidationMessage {
  e: 'forceOrder'
  E: number
  ps?: string
  st?: number
  o: {
    s: string
    S: 'BUY' | 'SELL'
    o: string
    f: string
    q: string
    p: string
    ap: string
    X: string
    l: string
    z: string
    T: number
  }
}
