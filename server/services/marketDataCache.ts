import pLimit from 'p-limit'
import type { RecoveryModelConfig } from '../config/model.ts'
import { BinanceClient } from '../binance/client.ts'
import { discoverUniverse } from '../binance/universe.ts'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../binance/types.ts'

export interface CacheRefreshResult {
  requested: BinanceSymbol[]
  ranking: BinanceSymbol[]
  candles: Map<string, MarketCandle[]>
  tickers: Map<string, BinanceTicker>
  failures: Map<string, string>
  requestCount: number
}

export class MarketDataCache {
  private requested: BinanceSymbol[] = []
  private ranking: BinanceSymbol[] = []
  private candles = new Map<string, MarketCandle[]>()
  private tickers = new Map<string, BinanceTicker>()
  private failures = new Map<string, string>()
  private requestCount = 0

  constructor(private readonly client: BinanceClient, private readonly config: RecoveryModelConfig) {}

  async initialize(): Promise<CacheRefreshResult> {
    const info = await this.client.exchangeInfo()
    this.requestCount += 1
    const universe = discoverUniverse(info, this.config.excludedSymbols)
    this.requested = universe.requested
    this.ranking = universe.ranking
    await Promise.all([this.loadHistory(), this.refreshTickers().catch(() => undefined)])
    return this.snapshot()
  }

  private async loadHistory(): Promise<void> {
    const limit = pLimit(this.config.requestConcurrency)
    await Promise.all(this.requested.map((instrument) => limit(async () => {
      try {
        const candles = await this.client.klines(instrument.symbol, this.config.interval, this.config.historyBars)
        this.requestCount += 1
        const closed = candles.filter((candle) => candle.closeTime < Date.now())
        this.candles.set(instrument.symbol, closed)
        this.failures.delete(instrument.symbol)
      } catch (error) {
        this.requestCount += 1
        this.failures.set(instrument.symbol, `request failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })))
  }

  async refreshIncremental(): Promise<CacheRefreshResult> {
    const limit = pLimit(this.config.requestConcurrency)
    await Promise.all(this.requested.map((instrument) => limit(async () => {
      try {
        const recent = await this.client.klines(instrument.symbol, this.config.interval, this.config.incrementalBars)
        this.requestCount += 1
        const merged = new Map((this.candles.get(instrument.symbol) ?? []).map((candle) => [candle.t, candle]))
        for (const candle of recent) if (candle.closeTime < Date.now()) merged.set(candle.t, candle)
        const next = [...merged.values()].sort((a, b) => a.t - b.t).slice(-this.config.historyBars)
        this.candles.set(instrument.symbol, next)
        this.failures.delete(instrument.symbol)
      } catch (error) {
        this.requestCount += 1
        if (!this.candles.has(instrument.symbol)) this.failures.set(instrument.symbol, `request failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    })))
    return this.snapshot()
  }

  async refreshTickers(): Promise<void> {
    try {
      const tickers = await this.client.tickers24h()
      this.requestCount += 1
      this.tickers = new Map(tickers.map((ticker) => [ticker.symbol, ticker]))
    } catch (error) {
      this.requestCount += 1
      if (this.tickers.size === 0) throw error
    }
  }

  snapshot(): CacheRefreshResult {
    return {
      requested: this.requested, ranking: this.ranking,
      candles: new Map(this.candles), tickers: new Map(this.tickers), failures: new Map(this.failures),
      requestCount: this.requestCount,
    }
  }
}
