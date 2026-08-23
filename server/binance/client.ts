import type {
  BinanceExchangeInfo, BinanceFundingInfoRow, BinanceFundingRateRow, BinanceOpenInterestRow,
  BinancePremiumIndexRow, BinanceTicker, MarketCandle, RawKline,
} from './types.ts'

export interface BinanceClientOptions {
  baseUrl?: string
  timeoutMs: number
  retryLimit: number
}

export class BinanceHttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
    this.name = 'BinanceHttpError'
  }
}

export class BinanceClient {
  private readonly baseUrl: string

  constructor(private readonly options: BinanceClientOptions) {
    this.baseUrl = options.baseUrl ?? process.env.BINANCE_BASE_URL ?? 'https://fapi.binance.com'
  }

  private async request<T>(path: string, params: Record<string, string | number> = {}): Promise<T> {
    const url = new URL(path, this.baseUrl)
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value))
    let lastError: Error | null = null
    for (let attempt = 0; attempt <= this.options.retryLimit; attempt += 1) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), this.options.timeoutMs)
      try {
        const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
        if (response.ok) return await response.json() as T
        const body = (await response.text()).slice(0, 300)
        const error = new BinanceHttpError(response.status, `Binance ${response.status} ${path}: ${body}`)
        if (![418, 429].includes(response.status) && response.status < 500) throw error
        lastError = error
        const retryAfter = Number(response.headers.get('retry-after'))
        const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(8_000, 300 * 2 ** attempt)
        await new Promise((resolve) => setTimeout(resolve, delay))
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error))
        if (error instanceof BinanceHttpError && ![418, 429].includes(error.status) && error.status < 500) throw error
        if (attempt < this.options.retryLimit) await new Promise((resolve) => setTimeout(resolve, Math.min(8_000, 300 * 2 ** attempt)))
      } finally {
        clearTimeout(timeout)
      }
    }
    throw lastError ?? new Error(`Binance request failed: ${path}`)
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
    return rows.map((row) => ({
      t: row[0], o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]),
      v: Number(row[5]), closeTime: row[6], quoteVolume: Number(row[7]), tradeCount: row[8], takerBuyBase: Number(row[9]),
    }))
  }
}
