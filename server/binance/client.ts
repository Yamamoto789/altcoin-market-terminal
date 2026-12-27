import { FetchJsonTransport, VenueHttpError, venueHttpConfigFromEnv, type JsonHttpTransport } from '../venues/http.ts'
import type {
  BinanceExchangeInfo, BinanceFundingInfoRow, BinanceFundingRateRow, BinanceOpenInterestRow,
  BinancePremiumIndexRow, BinanceTicker, MarketCandle, RawKline,
} from './types.ts'

export interface BinanceClientOptions {
  baseUrl?: string
  timeoutMs: number
  retryLimit: number
  transport?: JsonHttpTransport
}

export class BinanceHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'BinanceHttpError'
  }
}

export class BinanceClient {
  private readonly baseUrl: string

  private readonly transport: JsonHttpTransport

  constructor(options: BinanceClientOptions) {
    this.baseUrl = options.baseUrl ?? process.env.BINANCE_BASE_URL ?? 'https://fapi.binance.com'
    this.transport = options.transport ?? new FetchJsonTransport(venueHttpConfigFromEnv(options))
  }

  private async request<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    try {
      const result = await this.transport.request<T>({ url: new URL(path, this.baseUrl).href, query: params })
      return result.data
    } catch (error) {
      if (error instanceof VenueHttpError) throw new BinanceHttpError(error.status, `Binance ${error.status} ${path}`)
      throw error
    }
  }

  exchangeInfo(): Promise<BinanceExchangeInfo> {
    return this.request('/fapi/v1/exchangeInfo')
  }

  tickers24h(): Promise<BinanceTicker[]> {
    return this.request('/fapi/v1/ticker/24hr')
  }

  openInterestHistory(symbol: string, options: { period?: '15m'; limit?: number; startTime?: number; endTime?: number } = {}): Promise<BinanceOpenInterestRow[]> {
    const params: Record<string, string | number> = { symbol, period: options.period ?? '15m', limit: options.limit ?? 30 }
    if (options.startTime !== undefined) params.startTime = options.startTime
    if (options.endTime !== undefined) params.endTime = options.endTime
    return this.request('/futures/data/openInterestHist', params)
  }

  fundingRateHistory(symbol?: string, options: { limit?: number; startTime?: number; endTime?: number } = {}): Promise<BinanceFundingRateRow[]> {
    const params: Record<string, string | number> = { limit: options.limit ?? 100 }
    if (symbol) params.symbol = symbol
    if (options.startTime !== undefined) params.startTime = options.startTime
    if (options.endTime !== undefined) params.endTime = options.endTime
    return this.request('/fapi/v1/fundingRate', params)
  }

  async premiumIndexes(symbol?: string): Promise<BinancePremiumIndexRow[]> {
    const result = await this.request<BinancePremiumIndexRow | BinancePremiumIndexRow[]>('/fapi/v1/premiumIndex', symbol ? { symbol } : {})
    return Array.isArray(result) ? result : [result]
  }

  fundingInfo(): Promise<BinanceFundingInfoRow[]> {
    return this.request('/fapi/v1/fundingInfo')
  }

  async klines(symbol: string, interval: '15m', input: number | { limit?: number; startTime?: number; endTime?: number }): Promise<MarketCandle[]> {
    const options = typeof input === 'number' ? { limit: input } : input
    const params: Record<string, string | number> = { symbol, interval, limit: options.limit ?? 500 }
    if (options.startTime !== undefined) params.startTime = options.startTime
    if (options.endTime !== undefined) params.endTime = options.endTime
    const rows = await this.request<RawKline[]>('/fapi/v1/klines', params)
    return rows.map((row) => {
      const numbers = [row[1], row[2], row[3], row[4], row[5], row[7], row[9]]
      if (!numbers.every((value) => typeof value === 'string' && value.trim() && Number.isFinite(Number(value)))
        || !Number.isSafeInteger(row[0]) || row[6] !== row[0] + 15 * 60_000 - 1
        || Math.min(...numbers.slice(0, 4).map(Number)) <= 0 || Number(row[5]) < 0 || Number(row[7]) < 0
        || Number(row[9]) < 0 || Number(row[9]) > Number(row[5])) {
        throw new Error(`Invalid 15m candle for ${symbol}`)
      }
      const quoteBuy = typeof row[10] === 'string' && row[10].trim() ? Number(row[10]) : NaN
      return {
        t: row[0], o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]),
        v: Number(row[5]), closeTime: row[6], quoteVolume: Number(row[7]), tradeCount: row[8], takerBuyBase: Number(row[9]),
        takerBuyQuote: quoteBuy >= 0 && quoteBuy <= Number(row[7]) ? quoteBuy : undefined,
      }
    })
  }
}
