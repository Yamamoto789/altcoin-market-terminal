import pLimit from 'p-limit'
import type { BinanceClient } from '../binance/client.ts'
import type { BinanceLiquidationMessage } from '../binance/types.ts'
import {
  aggregateLiquidations, normalizeCurrentFunding, normalizeFundingHistory,
  normalizeLiquidation, normalizeOpenInterest, takerFlowFromCandles,
  type CurrentFundingState, type NormalizedFunding, type NormalizedLiquidation,
  type NormalizedOpenInterest,
} from '../domain/marketStructure.ts'
import {
  buildMarketStructureState, marketStructureThresholdsFromEnv,
  type MarketStructureStateResult, type MarketStructureThresholds,
} from '../domain/marketStructureState.ts'
import type { StorageRepositories } from '../storage/types.ts'
import type { MarketDataCache } from './marketDataCache.ts'

export interface MarketStructureServiceConfig {
  symbolLimit: number
  concurrency: number
  oiRefreshMs: number
  fundingRefreshMs: number
  historyRefreshMs: number
  liquidationRetentionMs: number
  websocketUrl: string
  stateThresholds: MarketStructureThresholds
}

export function marketStructureConfigFromEnv(): MarketStructureServiceConfig {
  return {
    symbolLimit: Number(process.env.MARKET_STRUCTURE_SYMBOL_LIMIT ?? 100),
    concurrency: Number(process.env.MARKET_STRUCTURE_CONCURRENCY ?? 8),
    oiRefreshMs: Number(process.env.OPEN_INTEREST_REFRESH_MS ?? 5 * 60_000),
    fundingRefreshMs: Number(process.env.FUNDING_REFRESH_MS ?? 30_000),
    historyRefreshMs: Number(process.env.MARKET_STRUCTURE_HISTORY_REFRESH_MS ?? 30 * 60_000),
    liquidationRetentionMs: Number(process.env.LIQUIDATION_RETENTION_MS ?? 7 * 24 * 60 * 60_000),
    websocketUrl: process.env.BINANCE_LIQUIDATION_WS_URL ?? 'wss://fstream.binance.com/market/ws/!forceOrder@arr',
    stateThresholds: marketStructureThresholdsFromEnv(),
  }
}

export class BinanceMarketStructureService {
  private openInterest = new Map<string, NormalizedOpenInterest[]>()
  private fundingHistory = new Map<string, NormalizedFunding[]>()
  private currentFunding = new Map<string, CurrentFundingState>()
  private liquidations: NormalizedLiquidation[] = []
  private takerFlow = new Map<string, ReturnType<typeof takerFlowFromCandles> & { knownAt: number }>()
  private states = new Map<string, MarketStructureStateResult>()
  private timers: NodeJS.Timeout[] = []
  private websocket: WebSocket | null = null
  private stopped = true
  private reconnectAttempt = 0
  private liquidationCoverageFrom: number | null = null
  private lastOiSuccessAt: number | null = null
  private lastFundingSuccessAt: number | null = null
  private lastLiquidationAt: number | null = null
  private lastError: string | null = null
  private building = false
  private liquidationSessionId: string | null = null
  private readonly inFlight = new Set<Promise<void>>()

  constructor(
    private readonly client: BinanceClient,
    private readonly cache: MarketDataCache,
    private readonly storage: StorageRepositories | null,
    private readonly config: MarketStructureServiceConfig,
  ) {
    this.storage?.coverageIntervals.closeDangling('BINANCE', 'LIQUIDATION')
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    this.launch(() => this.refreshAll())
    this.timers.push(setInterval(() => this.launch(() => this.refreshOpenInterest()), this.config.oiRefreshMs))
    this.timers.push(setInterval(() => this.launch(() => this.refreshCurrentFunding()), this.config.fundingRefreshMs))
    this.timers.push(setInterval(() => this.launch(() => this.refreshFundingHistory()), this.config.historyRefreshMs))
    this.connectLiquidations()
  }

  stop(): void {
    this.stopped = true
    this.timers.forEach(clearInterval)
    this.timers = []
    this.finishLiquidationSession()
    this.websocket?.close()
    this.websocket = null
  }

  async settle(): Promise<void> { await Promise.allSettled([...this.inFlight]) }

  private launch(operation: () => Promise<void>): void {
    const task = operation().catch((error: unknown) => {
      this.lastError = error instanceof Error ? error.message : String(error)
    }).finally(() => this.inFlight.delete(task))
    this.inFlight.add(task)
  }

  private selectedSymbols(): string[] {
    const snapshot = this.cache.snapshot()
    return [...snapshot.ranking]
      .sort((a, b) => Number(snapshot.tickers.get(b.symbol)?.quoteVolume ?? 0) - Number(snapshot.tickers.get(a.symbol)?.quoteVolume ?? 0))
      .slice(0, Math.max(0, this.config.symbolLimit)).map((instrument) => instrument.symbol)
  }

  private instrumentId(symbol: string): number | null {
    return this.storage?.instruments.getByVenueSymbol('BINANCE', symbol)?.id ?? null
  }

  private async refreshAll(): Promise<void> {
    if (this.building) return
    this.building = true
    try {
      await Promise.all([this.refreshOpenInterest(), this.refreshCurrentFunding(), this.refreshFundingHistory()])
      this.lastError = null
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
    } finally { this.building = false }
  }

  async refreshOpenInterest(): Promise<void> {
    const limit = pLimit(this.config.concurrency)
    const ingestedAt = Date.now()
    const results = await Promise.allSettled(this.selectedSymbols().map((symbol) => limit(async () => {
      const normalized = normalizeOpenInterest(await this.client.openInterestHistory(symbol, { period: '15m', limit: 96 }), ingestedAt)
      this.openInterest.set(symbol, normalized)
      const instrumentId = this.instrumentId(symbol)
      if (instrumentId !== null && this.storage) this.storage.marketStructure.saveMany(normalized.map((row) => ({
        instrumentId, venue: 'BINANCE', observationType: 'OPEN_INTEREST', exchangeTimestamp: row.exchangeTimestamp,
        intervalStart: row.intervalStart, intervalEnd: row.intervalEnd, knownAt: row.knownAt, ingestedAt: row.ingestedAt,
        value: row, quality: { source: 'OFFICIAL_REST', historicalCoverage: 'LATEST_ONE_MONTH' },
      })))
    })))
    if (!results.some((result) => result.status === 'fulfilled')) throw new Error('All Binance OI requests failed')
    this.lastOiSuccessAt = Date.now()
    this.recomputeStates()
  }

  async refreshCurrentFunding(): Promise<void> {
    const ingestedAt = Date.now()
    const [premium, info] = await Promise.all([this.client.premiumIndexes(), this.client.fundingInfo()])
    this.currentFunding = new Map(normalizeCurrentFunding(premium, info, ingestedAt).map((row) => [row.symbol, row]))
    this.lastFundingSuccessAt = Date.now()
    this.recomputeStates()
  }

  async refreshFundingHistory(): Promise<void> {
    const limit = pLimit(this.config.concurrency)
    const ingestedAt = Date.now()
    const results = await Promise.allSettled(this.selectedSymbols().map((symbol) => limit(async () => {
      const normalized = normalizeFundingHistory(await this.client.fundingRateHistory(symbol, { limit: 100 }), ingestedAt)
      this.fundingHistory.set(symbol, normalized)
      const instrumentId = this.instrumentId(symbol)
      if (instrumentId !== null && this.storage) this.storage.marketStructure.saveMany(normalized.map((row) => ({
        instrumentId, venue: 'BINANCE', observationType: 'FUNDING', exchangeTimestamp: row.exchangeTimestamp,
        intervalStart: null, intervalEnd: null, knownAt: row.knownAt, ingestedAt: row.ingestedAt,
        value: row, quality: { source: 'OFFICIAL_REST', historicalCoverageFrom: normalized[0]?.knownAt ?? null },
      })))
    })))
    if (!results.some((result) => result.status === 'fulfilled')) throw new Error('All Binance funding-history requests failed')
    this.recomputeStates()
  }

  ingestTakerFromCache(): void {
    const snapshot = this.cache.snapshot()
    const ingestedAt = Date.now()
    for (const instrument of snapshot.ranking) {
      const candles = snapshot.candles.get(instrument.symbol)?.slice(-96) ?? []
      if (!candles.length) continue
      const knownAt = candles.at(-1)!.closeTime
      const value = { ...takerFlowFromCandles(candles), knownAt }
      this.takerFlow.set(instrument.symbol, value)
      const instrumentId = this.instrumentId(instrument.symbol)
      if (instrumentId !== null && this.storage) this.storage.marketStructure.save({
        instrumentId, venue: 'BINANCE', observationType: 'TAKER_FLOW', exchangeTimestamp: knownAt,
        intervalStart: candles[0].t, intervalEnd: knownAt, knownAt, ingestedAt,
        value, quality: { source: 'OFFICIAL_CLOSED_KLINES', rawTradesDownloaded: false },
      })
    }
    this.recomputeStates()
  }

  private connectLiquidations(): void {
    if (this.stopped) return
    try {
      const websocket = new WebSocket(this.config.websocketUrl)
      this.websocket = websocket
      websocket.addEventListener('open', () => {
        this.reconnectAttempt = 0
        const startedAt = Date.now()
        this.liquidationCoverageFrom = startedAt
        this.liquidationSessionId = `BINANCE:LIQUIDATION:${startedAt}`
        try {
          this.storage?.coverageIntervals.start({
            id: this.liquidationSessionId, venue: 'BINANCE', feed: 'LIQUIDATION',
            startedAt, endedAt: null,
            details: { source: 'OFFICIAL_LIVE_STREAM', historicalBackfillAvailable: false },
          })
        } catch (error) {
          this.lastError = `Unable to persist liquidation coverage: ${error instanceof Error ? error.message : String(error)}`
        }
      })
      websocket.addEventListener('message', (event) => {
        if (typeof event.data !== 'string') return
        try {
          const row = normalizeLiquidation(JSON.parse(event.data) as BinanceLiquidationMessage, Date.now())
          if (!row) return
          this.lastLiquidationAt = row.knownAt
          this.liquidations.push(row)
          this.liquidations = this.liquidations.filter((item) => item.exchangeTimestamp >= Date.now() - this.config.liquidationRetentionMs)
          const instrumentId = this.instrumentId(row.symbol)
          if (instrumentId !== null && this.storage) this.storage.marketStructure.save({
            instrumentId, venue: 'BINANCE', observationType: 'LIQUIDATION', exchangeTimestamp: row.exchangeTimestamp,
            intervalStart: null, intervalEnd: null, knownAt: row.knownAt, ingestedAt: row.ingestedAt,
            value: row, quality: { source: 'OFFICIAL_LIVE_STREAM', historicalCoverageFrom: this.liquidationCoverageFrom },
          })
          this.recomputeStates([row.symbol])
        } catch { /* malformed frames do not kill the stream */ }
      })
      websocket.addEventListener('close', () => {
        this.finishLiquidationSession()
        this.scheduleReconnect()
      })
      websocket.addEventListener('error', () => { this.lastError = 'Binance liquidation stream error' })
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped) return
    const delay = Math.min(30_000, 500 * 2 ** this.reconnectAttempt++)
    setTimeout(() => this.connectLiquidations(), delay)
  }

  private finishLiquidationSession(): void {
    try {
      if (this.liquidationSessionId) this.storage?.coverageIntervals.finish(this.liquidationSessionId, Date.now())
    } catch (error) {
      this.lastError = `Unable to close liquidation coverage: ${error instanceof Error ? error.message : String(error)}`
    }
    this.liquidationSessionId = null
    this.liquidationCoverageFrom = null
  }

  private recomputeStates(symbols = this.selectedSymbols()): void {
    const snapshot = this.cache.snapshot()
    const ingestedAt = Date.now()
    for (const symbol of symbols) {
      const candles = snapshot.candles.get(symbol) ?? []
      const evaluationAt = candles.at(-1)?.closeTime ?? ingestedAt
      const state = buildMarketStructureState({
        symbol, evaluationAt, candles,
        openInterest: this.openInterest.get(symbol) ?? [],
        fundingHistory: this.fundingHistory.get(symbol) ?? [],
        currentFunding: this.currentFunding.get(symbol) ?? null,
        liquidations: this.liquidations.filter((row) => row.symbol === symbol),
        liquidationCoverageFrom: this.liquidationCoverageFrom,
      }, this.config.stateThresholds)
      this.states.set(symbol, state)
      const instrumentId = this.instrumentId(symbol)
      if (instrumentId !== null && this.storage) this.storage.marketStructure.save({
        instrumentId, venue: 'BINANCE', observationType: 'STATE', exchangeTimestamp: evaluationAt,
        intervalStart: state.window.startAt, intervalEnd: state.window.endAt,
        knownAt: evaluationAt, ingestedAt, value: state,
        quality: state.dataQuality,
      })
    }
  }

  market() {
    const selected = this.selectedSymbols()
    const rows = selected.flatMap((symbol) => {
      const state = this.states.get(symbol)
      return state ? [state] : []
    }).sort((a, b) => a.symbol.localeCompare(b.symbol))
    const stateCounts = Object.fromEntries([
      'RISK_REBUILD', 'SHORT_COVERING', 'LEVERAGED_CHASE', 'FAILED_RECOVERY', 'NEUTRAL', 'INCOMPLETE',
    ].map((state) => [state, rows.filter((row) => row.state === state).length]))
    return {
      computedAt: Math.max(0, ...rows.map((row) => row.evaluatedAt)) || null,
      coverage: {
        requested: selected.length, computed: rows.length,
        complete: rows.filter((row) => row.state !== 'INCOMPLETE').length,
        incomplete: rows.filter((row) => row.state === 'INCOMPLETE').length,
        averageCompleteness: rows.length
          ? rows.reduce((sum, row) => sum + row.dataQuality.completeness, 0) / rows.length : 0,
      },
      stateCounts, thresholds: this.config.stateThresholds,
      confidenceMeaning: 'DATA_COMPLETENESS_ONLY' as const,
      rows,
    }
  }

  state(symbol: string): MarketStructureStateResult | null {
    return this.states.get(symbol.toUpperCase()) ?? null
  }

  status() {
    return {
      building: this.building, selectedSymbols: this.selectedSymbols().length,
      oiCoverage: this.openInterest.size, fundingHistoryCoverage: this.fundingHistory.size,
      currentFundingCoverage: this.currentFunding.size, liquidationHistoricalAvailable: false,
      liquidationCoverageFrom: this.liquidationCoverageFrom, lastOiSuccessAt: this.lastOiSuccessAt,
      lastFundingSuccessAt: this.lastFundingSuccessAt, lastLiquidationAt: this.lastLiquidationAt,
      liquidationStream: this.websocket?.readyState === WebSocket.OPEN ? 'CONNECTED' : this.stopped ? 'DISCONNECTED' : 'DEGRADED',
      stateCoverage: this.states.size,
      stateComputedAt: Math.max(0, ...[...this.states.values()].map((state) => state.evaluatedAt)) || null,
      lastError: this.lastError,
    }
  }

  symbol(symbol: string) {
    const normalized = symbol.toUpperCase()
    const liquidations = this.liquidations.filter((row) => row.symbol === normalized)
    return {
      symbol: normalized, openInterest: this.openInterest.get(normalized) ?? [],
      fundingHistory: this.fundingHistory.get(normalized) ?? [], currentFunding: this.currentFunding.get(normalized) ?? null,
      liquidations: { historicalCoverageFrom: this.liquidationCoverageFrom, raw: liquidations,
        aggregate1m: aggregateLiquidations(liquidations, 60_000), aggregate15m: aggregateLiquidations(liquidations, 15 * 60_000) },
      takerFlow: this.takerFlow.get(normalized) ?? null,
      state: this.states.get(normalized) ?? null,
    }
  }
}
