import pLimit from 'p-limit'
import type { BinanceClient } from '../binance/client.ts'
import type { BinanceLiquidationMessage } from '../binance/types.ts'
import {
  aggregateLiquidations, completeCandleWindow, normalizeCurrentFunding, normalizeFundingHistory,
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
  liquidationSilenceMs?: number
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
    liquidationSilenceMs: Number(process.env.BINANCE_LIQUIDATION_SILENCE_MS ?? 120_000),
    websocketUrl: process.env.BINANCE_LIQUIDATION_WS_URL ?? 'wss://fstream.binance.com/market/ws/!forceOrder@arr',
    stateThresholds: marketStructureThresholdsFromEnv(),
  }
}

export class BinanceMarketStructureService {
  private openInterest = new Map<string, NormalizedOpenInterest[]>()
  private fundingHistory = new Map<string, NormalizedFunding[]>()
  private currentFunding = new Map<string, CurrentFundingState>()
  private liquidations = new Map<string, NormalizedLiquidation[]>()
  private nextPruneAt = 0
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
  private readonly refreshErrors = new Map<string, string>()
  private readonly running = new Set<string>()
  private reconnectTimer?: NodeJS.Timeout
  private silenceTimer?: NodeJS.Timeout
  private lastConfirmedAt: number | null = null
  private liquidationSessionId: string | null = null
  private readonly inFlight = new Set<Promise<void>>()

  constructor(
    private readonly client: BinanceClient,
    private readonly cache: MarketDataCache,
    private readonly storage: StorageRepositories | null,
    private readonly config: MarketStructureServiceConfig,
    private readonly socketFactory: (url: string) => WebSocket = (url) => new WebSocket(url),
  ) {
    this.storage?.coverageIntervals.closeDangling('BINANCE', 'LIQUIDATION')
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    const schedule = (key: string, interval: number, operation: () => Promise<void>) => {
      const refresh = () => this.launch(key, operation)
      refresh()
      this.timers.push(setInterval(refresh, interval))
    }
    schedule('oi', this.config.oiRefreshMs, () => this.refreshOpenInterest())
    schedule('funding', this.config.fundingRefreshMs, () => this.refreshCurrentFunding())
    schedule('history', this.config.historyRefreshMs, () => this.refreshFundingHistory())
    this.connectLiquidations()
  }

  stop(): void {
    this.stopped = true
    this.timers.forEach(clearInterval)
    this.timers = []
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = undefined
    if (this.websocket) this.disconnect(this.websocket)
  }

  async settle(): Promise<void> { await Promise.allSettled([...this.inFlight]) }

  private launch(key: string, operation: () => Promise<void>): void {
    if (this.stopped || this.running.has(key)) return
    this.running.add(key)
    const task = operation().then(() => {
      this.refreshErrors.delete(key)
    }).catch((error: unknown) => {
      this.refreshErrors.set(key, error instanceof Error ? error.message : String(error))
      // Even during a sustained REST outage, previously valid inputs must age out.
      if (!this.stopped) this.recomputeStates(false)
    }).finally(() => {
      this.running.delete(key)
      this.inFlight.delete(task)
    })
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

  async refreshOpenInterest(): Promise<void> {
    const limit = pLimit(this.config.concurrency)
    const results = await Promise.allSettled(this.selectedSymbols().map((symbol) => limit(async () => {
      const normalized = normalizeOpenInterest(await this.client.openInterestHistory(symbol, { period: '15m', limit: 96 }), Date.now())
        .filter((row) => row.symbol === symbol)
      if (!normalized.length) throw new Error('No valid open interest data')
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
    const [premium, info] = await Promise.allSettled([this.client.premiumIndexes(), this.client.fundingInfo()])
    if (premium.status === 'rejected') throw premium.reason
    if (info.status === 'rejected') throw info.reason
    const normalized = normalizeCurrentFunding(premium.value, info.value, Date.now())
    if (!normalized.length) throw new Error('No valid current funding data')
    this.currentFunding = new Map(normalized.map((row) => [row.symbol, row]))
    this.lastFundingSuccessAt = Date.now()
    this.recomputeStates()
  }

  async refreshFundingHistory(): Promise<void> {
    const limit = pLimit(this.config.concurrency)
    const results = await Promise.allSettled(this.selectedSymbols().map((symbol) => limit(async () => {
      const normalized = normalizeFundingHistory(await this.client.fundingRateHistory(symbol, { limit: 100 }), Date.now())
        .filter((row) => row.symbol === symbol)
      if (!normalized.length) throw new Error('No valid historical funding data')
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
    this.takerFlow.clear()
    for (const instrument of snapshot.ranking) {
      const candles = snapshot.candles.get(instrument.symbol)?.slice(-96) ?? []
      if (!completeCandleWindow(candles, 24 * 60 * 60_000)) continue
      const knownAt = candles.at(-1)!.closeTime
      if (knownAt > ingestedAt || ingestedAt - knownAt > this.config.stateThresholds.takerStaleAfterMs) continue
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
      const websocket = this.socketFactory(this.config.websocketUrl)
      this.websocket = websocket
      this.armWatchdog(websocket)
      websocket.addEventListener('open', () => {
        if (this.websocket !== websocket || this.stopped) return
        const startedAt = Date.now()
        this.lastConfirmedAt = startedAt
        this.armWatchdog(websocket)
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
        if (this.websocket !== websocket || this.stopped || typeof event.data !== 'string') return
        const now = Date.now()
        if (this.lastConfirmedAt === null || now - this.lastConfirmedAt > this.silenceMs) {
          this.disconnect(websocket, 'Binance liquidation stream timed out')
          return
        }
        let row: NormalizedLiquidation | null
        try {
          row = normalizeLiquidation(JSON.parse(event.data) as BinanceLiquidationMessage, now)
        } catch { return }
        if (!row) return
        this.lastConfirmedAt = now
        this.reconnectAttempt = 0
        this.lastError = null
        this.armWatchdog(websocket)
        this.lastLiquidationAt = row.knownAt
        const events = this.liquidations.get(row.symbol)
        if (events) events.push(row)
        else this.liquidations.set(row.symbol, [row])
        this.pruneLiquidations(now)
        try {
          const instrumentId = this.instrumentId(row.symbol)
          if (instrumentId !== null && this.storage) this.storage.marketStructure.save({
            instrumentId, venue: 'BINANCE', observationType: 'LIQUIDATION', exchangeTimestamp: row.exchangeTimestamp,
            intervalStart: null, intervalEnd: null, knownAt: row.knownAt, ingestedAt: row.ingestedAt,
            value: row, quality: { source: 'OFFICIAL_LIVE_STREAM', historicalCoverageFrom: this.liquidationCoverageFrom },
          })
        } catch (error) {
          this.lastError = `Unable to persist liquidation: ${error instanceof Error ? error.message : String(error)}`
        }
      })
      websocket.addEventListener('close', () => this.disconnect(websocket, 'Binance liquidation stream closed'))
      websocket.addEventListener('error', () => this.disconnect(websocket, 'Binance liquidation stream error'))
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.scheduleReconnect()
    }
  }

  private get silenceMs(): number {
    const ms = this.config.liquidationSilenceMs
    return ms && Number.isSafeInteger(ms) && ms > 0 && ms <= 2_147_483_647 ? ms : 120_000
  }

  private armWatchdog(socket: WebSocket): void {
    clearTimeout(this.silenceTimer)
    this.silenceTimer = setTimeout(() => this.disconnect(socket, 'Binance liquidation stream timed out'), this.silenceMs)
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return
    const delay = Math.min(30_000, 500 * 2 ** this.reconnectAttempt++)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      this.connectLiquidations()
    }, delay)
  }

  private disconnect(socket: WebSocket, reason?: string): void {
    if (this.websocket !== socket) return
    this.websocket = null
    clearTimeout(this.silenceTimer)
    if (reason) this.lastError = reason
    try {
      if (this.liquidationSessionId && this.lastConfirmedAt !== null) {
        this.storage?.coverageIntervals.finish(this.liquidationSessionId, this.lastConfirmedAt)
      }
    } catch (error) {
      this.lastError = `Unable to close liquidation coverage: ${error instanceof Error ? error.message : String(error)}`
    }
    this.liquidationSessionId = null
    this.liquidationCoverageFrom = null
    this.lastConfirmedAt = null
    if (socket.readyState < WebSocket.CLOSING) socket.close()
    this.scheduleReconnect()
    this.recomputeStates(false)
  }

  private pruneLiquidations(now: number): void {
    if (now < this.nextPruneAt) return
    this.nextPruneAt = now + 60_000
    for (const [symbol, events] of this.liquidations) {
      const retained = events.filter((row) => row.exchangeTimestamp >= now - this.config.liquidationRetentionMs)
      if (retained.length) this.liquidations.set(symbol, retained)
      else this.liquidations.delete(symbol)
    }
  }

  private recomputeStates(persist = true): void {
    const symbols = new Set(this.selectedSymbols())
    for (const symbol of this.states.keys()) if (!symbols.has(symbol)) this.states.delete(symbol)
    const snapshot = this.cache.snapshot()
    const ingestedAt = Date.now()
    this.pruneLiquidations(ingestedAt)
    for (const symbol of symbols) {
      const candles = snapshot.candles.get(symbol) ?? []
      const evaluationAt = ingestedAt
      const state = buildMarketStructureState({
        symbol, evaluationAt, candles,
        openInterest: this.openInterest.get(symbol) ?? [],
        fundingHistory: this.fundingHistory.get(symbol) ?? [],
        currentFunding: this.currentFunding.get(symbol) ?? null,
        currentFundingStaleAfterMs: 2 * this.config.fundingRefreshMs,
        liquidations: this.liquidations.get(symbol) ?? [],
        liquidationCoverageTo: this.lastConfirmedAt,
        liquidationCoverageFrom: this.liquidationCoverageFrom,
      }, this.config.stateThresholds)
      const previous = this.states.get(symbol)
      this.states.set(symbol, state)
      // Preserve decision changes and bar snapshots without writing every funding poll.
      if (!persist || state.price.endKnownAt === null || (previous && previous.window.endAt === state.window.endAt && previous.state === state.state
        && previous.funding.source === state.funding.source && previous.dataQuality.completeness === state.dataQuality.completeness)) continue
      const instrumentId = this.instrumentId(symbol)
      if (instrumentId !== null && this.storage) this.storage.marketStructure.save({
        instrumentId, venue: 'BINANCE', observationType: 'STATE', exchangeTimestamp: state.window.endAt,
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
      building: this.running.size > 0, selectedSymbols: this.selectedSymbols().length,
      oiCoverage: this.openInterest.size, fundingHistoryCoverage: this.fundingHistory.size,
      currentFundingCoverage: this.currentFunding.size, liquidationHistoricalAvailable: false,
      liquidationCoverageFrom: this.liquidationCoverageFrom, lastOiSuccessAt: this.lastOiSuccessAt,
      lastFundingSuccessAt: this.lastFundingSuccessAt, lastLiquidationAt: this.lastLiquidationAt,
      liquidationStream: this.websocket?.readyState === WebSocket.OPEN ? 'CONNECTED' : this.stopped ? 'DISCONNECTED' : 'DEGRADED',
      stateCoverage: this.states.size,
      stateComputedAt: Math.max(0, ...[...this.states.values()].map((state) => state.evaluatedAt)) || null,
      lastError: this.lastError ?? [...this.refreshErrors.values()][0] ?? null,
    }
  }

  symbol(symbol: string) {
    const normalized = symbol.toUpperCase()
    const liquidations = this.liquidations.get(normalized) ?? []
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
