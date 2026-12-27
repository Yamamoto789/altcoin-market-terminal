import { setImmediate } from 'node:timers/promises'
import pLimit from 'p-limit'
import type { RecoveryModelConfig } from '../config/model.ts'
import { validateCandles } from '../domain/validation.ts'
import type { BinanceClient } from '../binance/client.ts'
import { discoverUniverse } from '../binance/universe.ts'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../binance/types.ts'
import type { Candle15mRecord, StorageRepositories } from '../storage/types.ts'

export interface CacheRefreshResult {
  requested: BinanceSymbol[]
  ranking: BinanceSymbol[]
  candles: Map<string, MarketCandle[]>
  tickers: Map<string, BinanceTicker>
  failures: Map<string, string>
  requestCount: number
  storageLastError: string | null
  universeError?: string | null
  historyLimited?: boolean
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

  private readonly attemptedFrom = new Map<string, number>()
  private universeAt = 0
  private tickerAt = 0
  private historyLimited = false
  private retainedFrom: number | null = null
  private lastUniverseError: string | null = null

  private baselineStart(onset: number): number {
    const step = this.config.intervalMs
    return Math.floor(onset / step) * step - this.config.preCrashLookbackHours * 3_600_000
  }

  private oldestOpen(now: number): number {
    const { intervalMs, historyBars, maxEventHistoryBars } = this.config
    return (Math.floor(now / intervalMs) - Math.max(historyBars, maxEventHistoryBars)) * intervalMs
  }

  canRetainEvent(onset: number, now: number): boolean {
    return this.baselineStart(onset) >= this.oldestOpen(now)
  }

  // An event owns its pre-onset baseline until recovery, expiry or supersession.
  retainEvent(onset: number | null): void {
    this.retainedFrom = onset === null ? null : this.baselineStart(onset)
  }

  constructor(
    private readonly client: Pick<BinanceClient, 'exchangeInfo' | 'tickers24h' | 'klines'>,
    private readonly config: RecoveryModelConfig,
    private readonly storage: StorageRepositories | null = null,
  ) {}

  async initialize(signal?: AbortSignal): Promise<CacheRefreshResult> {
    await this.discover()
    if (signal?.aborted) return this.snapshot()
    if (this.config.eventStartAt !== null) this.retainEvent(this.config.eventStartAt)
    await Promise.all([this.updateCandles(signal), this.refreshTickers().catch(() => undefined)])
    return this.snapshot()
  }

  private async discover(): Promise<void> {
    this.requestCount += 1
    const info = await this.client.exchangeInfo()
    const universe = discoverUniverse(info, this.config.excludedSymbols)
    if (!universe.ranking.length) throw new Error('Empty Binance universe')
    this.requested = universe.requested
    this.ranking = universe.ranking
    const active = new Set(this.requested.map(i => i.symbol))
    for (const key of this.candles.keys()) if (!active.has(key)) this.candles.delete(key)
    for (const key of this.attemptedFrom.keys()) if (!active.has(key)) this.attemptedFrom.delete(key)
    for (const key of this.failures.keys()) if (!active.has(key)) this.failures.delete(key)
    this.persistUniverse(universe.active)
    this.universeAt = Date.now()
    this.lastUniverseError = null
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
        status: instrument.status, metadata: { sourceContractType: instrument.contractType, underlyingType: instrument.underlyingType }, lastSeenAt: observedAt,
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

  private async persistCandles(instruments: BinanceSymbol[], changed: Map<string, MarketCandle[]>): Promise<void> {
    if (!this.storage) return
    const ingestedAt = Date.now()
    try {
      // Yield between cold-start batches so the HTTP server can answer health checks.
      const batch: Candle15mRecord[] = []
      for (const instrument of instruments) {
        const instrumentId = this.instrumentIds.get(instrument.symbol)
        if (instrumentId === undefined) continue
        for (const candle of changed.get(instrument.symbol) ?? []) {
          batch.push({
            instrumentId, openAt: candle.t, closeAt: candle.closeTime, open: candle.o,
            high: candle.h, low: candle.l, close: candle.c, baseVolume: candle.v,
            quoteVolume: candle.quoteVolume, takerBuyBase: candle.takerBuyBase, takerBuyQuote: candle.takerBuyQuote,
            tradeCount: candle.tradeCount ?? null, knownAt: candle.closeTime, ingestedAt,
          })
          if (batch.length >= 2000) {
            this.storage.candles.upsertMany(batch)
            batch.length = 0
            await setImmediate()
          }
        }
      }
      if (batch.length) this.storage.candles.upsertMany(batch)
      this.storageLastError = null
    } catch (error) {
      this.storageLastError = error instanceof Error ? error.message : String(error)
      console.error(`[storage] candle persistence failed: ${this.storageLastError}`)
    }
  }

  private restore(symbol: string, from: number, to: number): MarketCandle[] {
    const id = this.instrumentIds.get(symbol)
    if (!this.storage || id === undefined) return []
    try {
      return this.storage.candles.listRange(id, from, to).map(row => ({
        t: row.openAt, closeTime: row.closeAt, o: row.open, h: row.high, l: row.low, c: row.close,
        v: row.baseVolume, quoteVolume: row.quoteVolume, takerBuyBase: row.takerBuyBase, takerBuyQuote: row.takerBuyQuote, tradeCount: row.tradeCount ?? undefined,
      }))
    } catch {
      return [] // REST can rebuild a missing or unreadable cache.
    }
  }

  private async updateCandles(signal?: AbortSignal): Promise<void> {
    const { intervalMs: step, historyBars, incrementalBars } = this.config
    const now = Date.now()
    const last = Math.floor(now / step) * step - step
    const oldest = this.oldestOpen(now)
    this.historyLimited = this.retainedFrom !== null && this.retainedFrom < oldest
    const from = Math.max(oldest, Math.min(last - (historyBars - 1) * step, this.retainedFrom ?? Infinity))
    const changed = new Map<string, MarketCandle[]>()
    const limit = pLimit(this.config.requestConcurrency)
    await Promise.all(this.requested.map(({ symbol }) => limit(async () => {
      if (signal?.aborted) return
      try {
        const old = this.candles.get(symbol) ?? this.restore(symbol, from, last)
        const bars = new Map(old.filter(b => b.t >= from && b.t <= last).map(b => [b.t, b]))
        const fetched = new Map<number, MarketCandle>()
        const fetchRange = async (start: number, end: number) => {
          // Fixed boundaries keep all symbols aligned even if a sweep crosses a close.
          for (let t = start; t <= end; t += 1000 * step) {
            if (signal?.aborted) return
            const count = Math.min(1000, (end - t) / step + 1)
            this.requestCount += 1
            const rows = await this.client.klines(symbol, this.config.interval, {
              limit: count, startTime: t, endTime: t + count * step - 1,
            })
            for (const row of rows) {
              if (row.t < from || row.t > last || row.closeTime !== row.t + step - 1) continue
              bars.set(row.t, row)
              fetched.set(row.t, row)
            }
          }
        }
        // Extend the baseline once per event, without repeatedly polling pre-listing bars.
        if (old.length && old[0].t > from && from < (this.attemptedFrom.get(symbol) ?? Infinity)) {
          await fetchRange(from, old[0].t - step)
        }
        const refreshBars = !this.candles.has(symbol) && old.slice(-96).some(b => b.takerBuyQuote === undefined)
          ? Math.max(96, incrementalBars) : incrementalBars
        const nextOpen = (old.at(-1)?.t ?? from - step) + step
        await fetchRange(Math.max(from, Math.min(nextOpen, last - (refreshBars - 1) * step)), last)
        const sorted = () => [...bars.values()].sort((a, b) => a.t - b.t)
        let series = sorted()
        // Retry an internal hole once. Never fabricate pre-listing history.
        const gap = series.findIndex((b, i) => i > 0 && b.t !== series[i - 1].t + step)
        if (gap > 0) {
          await fetchRange(series[gap - 1].t + step, last)
          series = sorted()
        }
        const reason = validateCandles(series, step)
        if (reason || series.at(-1)?.t !== last) throw new Error(reason ?? 'missing latest closed candle')
        this.attemptedFrom.set(symbol, from)
        this.candles.set(symbol, series)
        this.failures.delete(symbol)
        changed.set(symbol, [...fetched.values()])
      } catch (error) {
        this.failures.set(symbol, error instanceof Error ? error.message : 'request failed')
      }
    })))
    if (!signal?.aborted) await this.persistCandles(this.requested, changed)
  }

  async refreshIncremental(signal?: AbortSignal): Promise<CacheRefreshResult> {
    if (!this.ranking.length) return this.initialize(signal)
    if (Date.now() - this.universeAt >= this.config.exchangeInfoRefreshMs) {
      try { await this.discover() } catch { this.lastUniverseError = 'Exchange information refresh failed' }
    }
    await this.updateCandles(signal)
    return this.snapshot()
  }

  async refreshTickers(): Promise<void> {
    try {
      const tickers = await this.client.tickers24h()
      this.requestCount += 1
      this.tickerAt = Date.now()
      this.tickers = new Map(tickers.map((ticker) => [ticker.symbol, ticker]))
    } catch (error) {
      this.requestCount += 1
      this.tickers.clear()
      throw error
    }
  }

  snapshot(): CacheRefreshResult {
    const candles = new Map(this.candles)
    for (const symbol of this.failures.keys()) candles.delete(symbol)
    return {
      requested: this.requested, ranking: this.ranking,
      candles, tickers: Date.now() - this.tickerAt > this.config.tickerRefreshMs * 2 ? new Map() : new Map(this.tickers), failures: new Map(this.failures),
      requestCount: this.requestCount,
      storageLastError: this.storageLastError, universeError: this.lastUniverseError, historyLimited: this.historyLimited,
    }
  }
}
