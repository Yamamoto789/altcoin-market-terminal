import pLimit from 'p-limit'
import type { RecoveryModelConfig } from '../config/model.ts'
import { BinanceClient } from '../binance/client.ts'
import { discoverUniverse } from '../binance/universe.ts'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../binance/types.ts'
import type { StorageRepositories } from '../storage/types.ts'

export interface CacheRefreshResult {
  requested: BinanceSymbol[]
  ranking: BinanceSymbol[]
  candles: Map<string, MarketCandle[]>
  tickers: Map<string, BinanceTicker>
  failures: Map<string, string>
  requestCount: number
  storageLastError: string | null
}

export class MarketDataCache {
  private requested: BinanceSymbol[] = []
  private ranking: BinanceSymbol[] = []
  private candles = new Map<string, MarketCandle[]>()
  private tickers = new Map<string, BinanceTicker>()
  private failures = new Map<string, string>()
  private requestCount = 0
  private storageLastError: string | null = null
  private instrumentIds = new Map<string, number>()

  constructor(
    private readonly client: BinanceClient,
    private readonly config: RecoveryModelConfig,
    private readonly storage: StorageRepositories | null = null,
  ) {}

  async initialize(): Promise<CacheRefreshResult> {
    const info = await this.client.exchangeInfo()
    this.requestCount += 1
    const universe = discoverUniverse(info, this.config.excludedSymbols)
    this.requested = universe.requested
    this.ranking = universe.ranking
    this.persistUniverse(universe.active)
    await Promise.all([this.loadHistory(), this.refreshTickers().catch(() => undefined)])
    this.persistCandles(this.requested, this.config.historyBars)
    return this.snapshot()
  }

  private persistUniverse(instruments: BinanceSymbol[]): void {
    if (!this.storage) return
    const observedAt = Date.now()
    try {
      const records = this.storage.instruments.upsertMany(instruments.map((instrument) => ({
        canonicalId: `BINANCE:PERPETUAL:${instrument.baseAsset}:${instrument.quoteAsset}:${instrument.quoteAsset}`,
        venue: 'BINANCE', venueSymbol: instrument.symbol, base: instrument.baseAsset,
        quote: instrument.quoteAsset, settleAsset: instrument.quoteAsset, marketType: 'PERPETUAL',
        contractType: 'LINEAR', contractMultiplier: null, priceTick: null, quantityStep: null,
        status: instrument.status, metadata: { sourceContractType: instrument.contractType }, lastSeenAt: observedAt,
      })))
      this.instrumentIds = new Map(records.map((record) => [record.venueSymbol, record.id]))
      this.storage.exchangeMetadata.put('BINANCE', 'universe', {
        source: 'fapi/v1/exchangeInfo', activeContracts: instruments.length,
      }, observedAt)
      this.storageLastError = null
    } catch (error) {
      this.storageLastError = error instanceof Error ? error.message : String(error)
      console.error(`[storage] universe persistence failed: ${this.storageLastError}`)
    }
  }

  private persistCandles(instruments: BinanceSymbol[], bars: number): void {
    if (!this.storage) return
    const ingestedAt = Date.now()
    try {
      this.storage.candles.upsertMany(instruments.flatMap((instrument) => {
        const instrumentId = this.instrumentIds.get(instrument.symbol)
        if (instrumentId === undefined) return []
        return (this.candles.get(instrument.symbol) ?? []).slice(-bars).map((candle) => ({
          instrumentId, openAt: candle.t, closeAt: candle.closeTime, open: candle.o,
          high: candle.h, low: candle.l, close: candle.c, baseVolume: candle.v,
          quoteVolume: candle.quoteVolume, takerBuyBase: candle.takerBuyBase,
          tradeCount: candle.tradeCount ?? null, knownAt: candle.closeTime, ingestedAt,
        }))
      }))
      this.storageLastError = null
    } catch (error) {
      this.storageLastError = error instanceof Error ? error.message : String(error)
      console.error(`[storage] candle persistence failed: ${this.storageLastError}`)
    }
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
    this.persistCandles(this.requested, this.config.incrementalBars)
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
      storageLastError: this.storageLastError,
    }
  }
}
