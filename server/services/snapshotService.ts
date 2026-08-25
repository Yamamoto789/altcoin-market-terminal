import type {
  MarketEvent, OverviewSnapshot, RecoveryAsset, SymbolDetail, UniverseCoverage,
} from '../../handoff/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { analyzeRecoveryUniverse, NoActiveEventError } from '../domain/analysis.ts'
import { buildEvent, buildMarketMap, buildOverview } from '../domain/aggregates.ts'
import { median } from '../domain/statistics.ts'
import { buildAlwaysOnMarketSnapshot, type AlwaysOnMarketSnapshot } from '../domain/marketState.ts'
import { evaluateAlertRules } from '../domain/alerts.ts'
import type { BinanceMarketStructureService } from './marketStructureService.ts'
import { MarketDataCache } from './marketDataCache.ts'
import type { StorageRepositories } from '../storage/types.ts'
import { operationalLog } from '../observability/operationalLog.ts'

export interface CurrentModelSnapshot {
  event: MarketEvent
  assets: RecoveryAsset[]
  overview: OverviewSnapshot
  marketMap: ReturnType<typeof buildMarketMap>
  details: Map<string, SymbolDetail>
  coverage: UniverseCoverage
  computedAt: number
  diagnostics: {
    discovered: number
    requested: number
    computed: number
    excluded: number
    requestCount: number
    durationMs: number
    detectorMedianDrawdownPct: number
    eventStartDiagnostic: import('../domain/eventDetector.ts').MarketStressDiagnostic
    stressPeakDiagnostic: import('../domain/eventDetector.ts').MarketStressDiagnostic
    manualEvent: boolean
  }
}

export class ModelNotReadyError extends Error {
  code = 'MODEL_NOT_READY'
  constructor() { super('The first Binance model snapshot is still being built.') }
}

export class SnapshotService {
  private current: CurrentModelSnapshot | null = null
  private marketCurrent: AlwaysOnMarketSnapshot | null = null
  private initialized = false
  private building = false
  private lastError: string | null = null
  private noEventCandidate: { at: number; medianDrawdownPct: number } | null = null
  private modelTimer: NodeJS.Timeout | null = null
  private tickerTimer: NodeJS.Timeout | null = null
  private storageLastError: string | null = null
  private rebuildAttempts = 0
  private rebuildSuccesses = 0
  private rebuildFailures = 0
  private lastRebuildStartedAt: number | null = null
  private lastRebuildCompletedAt: number | null = null
  private lastRebuildDurationMs: number | null = null
  private storageWrites = 0
  private storageWriteFailures = 0
  private alertsDetected = 0
  private eventDetections = 0
  private stopped = true

  constructor(
    private readonly cache: MarketDataCache,
    private readonly config: RecoveryModelConfig,
    private readonly storage: StorageRepositories | null = null,
    private readonly marketStructure: BinanceMarketStructureService | null = null,
  ) {}

  async start(): Promise<void> {
    this.stopped = false
    try {
      await this.cache.initialize()
      if (this.stopped) return
      this.marketStructure?.start()
      await this.rebuild()
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      operationalLog('ERROR', 'snapshot.startup_failed', { error: this.lastError })
    } finally {
      this.initialized = true
      if (!this.stopped) {
        this.scheduleModelRefresh()
        this.tickerTimer = setInterval(() => void this.cache.refreshTickers().catch((error: unknown) => {
          this.lastError = error instanceof Error ? error.message : String(error)
        }), this.config.tickerRefreshMs)
      }
    }
  }

  stop(): void {
    this.stopped = true
    if (this.modelTimer) clearTimeout(this.modelTimer)
    if (this.tickerTimer) clearInterval(this.tickerTimer)
    this.marketStructure?.stop()
  }

  async settle(): Promise<void> { await this.marketStructure?.settle() }

  private scheduleModelRefresh(): void {
    if (this.stopped) return
    const now = Date.now()
    const nextBoundary = Math.floor(now / this.config.intervalMs) * this.config.intervalMs + this.config.intervalMs
    this.modelTimer = setTimeout(async () => {
      try {
        await this.cache.refreshIncremental()
        await this.rebuild()
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error)
        operationalLog('ERROR', 'snapshot.refresh_failed', { error: this.lastError })
      } finally {
        if (!this.stopped) this.scheduleModelRefresh()
      }
    }, nextBoundary - now + this.config.refreshDelayMs)
  }

  async rebuild(): Promise<CurrentModelSnapshot | null> {
    if (this.building) return this.current
    this.building = true
    const started = Date.now()
    this.rebuildAttempts += 1
    this.lastRebuildStartedAt = started
    const previousMarket = this.marketCurrent
    const previousModel = this.current
    try {
      const cached = this.cache.snapshot()
      this.marketStructure?.ingestTakerFromCache()
      const market = buildAlwaysOnMarketSnapshot({
        ranking: cached.ranking, candles: cached.candles, tickers: cached.tickers, failures: cached.failures,
      }, this.config)
      this.marketCurrent = market
      this.persistAlwaysOnMarket(market)
      const analysis = analyzeRecoveryUniverse({ ranking: cached.ranking, candles: cached.candles, tickers: cached.tickers, failures: cached.failures }, this.config)
      const event = buildEvent(analysis.eventStart, analysis.stressPeakAt, analysis.assets, analysis.details, this.config, analysis.eventDetectedAt)
      const computedAt = Math.max(...analysis.assets.map((asset) => asset.updatedAt), Date.now())
      const next: CurrentModelSnapshot = {
        event, assets: analysis.assets, overview: buildOverview(event, analysis.assets, analysis.details),
        marketMap: buildMarketMap(analysis.assets), details: analysis.details, coverage: analysis.coverage, computedAt,
        diagnostics: {
          discovered: cached.ranking.length, requested: analysis.coverage.requested, computed: analysis.coverage.computed,
          excluded: analysis.coverage.requested - analysis.coverage.computed, requestCount: cached.requestCount,
          durationMs: Date.now() - started, detectorMedianDrawdownPct: analysis.detectedMedianDrawdownPct, manualEvent: analysis.manualEvent,
          eventStartDiagnostic: analysis.eventStartDiagnostic, stressPeakDiagnostic: analysis.stressPeakDiagnostic,
        },
      }
      this.current = next
      if (event.status === 'ACTIVE' && previousModel?.event.id !== event.id) this.eventDetections += 1
      this.persistSnapshot(next)
      this.evaluateAndPersistAlerts(market, next, previousMarket, previousModel)
      this.lastError = null
      this.noEventCandidate = null
      this.rebuildSuccesses += 1
      operationalLog('INFO', 'snapshot.completed', {
        event: event.id, requestedSymbols: next.diagnostics.requested, computedSymbols: next.diagnostics.computed,
        excludedSymbols: next.diagnostics.excluded, modelDurationMs: next.diagnostics.durationMs,
        binanceRequests: next.diagnostics.requestCount, snapshotTimestamp: next.computedAt,
        medianDrawdown: event.medianDrawdownPct, medianRecovery: median(next.assets.map((asset) => asset.recovery.recoveryPct)),
      })
      return next
    } catch (error) {
      if (error instanceof NoActiveEventError) {
        this.current = null
        this.evaluateAndPersistAlerts(this.marketCurrent!, null, previousMarket, previousModel)
        this.lastError = null
        this.noEventCandidate = error.worstCandidate
        this.rebuildSuccesses += 1
        operationalLog('INFO', 'snapshot.completed', {
          event: null, marketComputedAt: this.marketCurrent?.computedAt ?? null,
          computedSymbols: this.marketCurrent?.coverage.computed ?? 0,
          durationMs: Date.now() - started,
        })
        return null
      }
      this.rebuildFailures += 1
      throw error
    } finally {
      this.lastRebuildCompletedAt = Date.now()
      this.lastRebuildDurationMs = this.lastRebuildCompletedAt - started
      this.building = false
    }
  }

  private evaluateAndPersistAlerts(
    market: AlwaysOnMarketSnapshot,
    model: CurrentModelSnapshot | null,
    previousMarket: AlwaysOnMarketSnapshot | null,
    previousModel: CurrentModelSnapshot | null,
  ): void {
    if (!this.storage) return
    try {
      const watchlist = new Set(this.storage.watchlists.get())
      const recovery = new Map(model?.assets.map((asset) => [asset.symbol, asset.recovery.recoveryPct]) ?? [])
      const previousRecovery = new Map(previousModel?.assets.map((asset) => [asset.symbol, asset.recovery.recoveryPct]) ?? [])
      const events = evaluateAlertRules(this.storage.alerts.listRules(true), {
        evaluatedAt: market.computedAt,
        activeEventId: model?.event.status === 'ACTIVE' ? model.event.id : null,
        previousActiveEventId: previousModel?.event.status === 'ACTIVE' ? previousModel.event.id : null,
        marketStressActive: market.status.stress.status === 'ACTIVE',
        previousMarketStressActive: previousMarket?.status.stress.status === 'ACTIVE',
        symbols: market.symbols.map((symbol) => {
          const structure = this.marketStructure?.state(symbol.symbol)
          return {
            symbol: symbol.symbol, aboveEma200: symbol.aboveEma200,
            recoveryPct: recovery.get(symbol.symbol) ?? null, inWatchlist: watchlist.has(symbol.symbol),
            fundingRate: structure?.funding.rate ?? null,
            oiChangePct: structure?.openInterest.changePct ?? null, venue: 'BINANCE' as const,
          }
        }),
        previousSymbols: previousMarket?.symbols.map((symbol) => ({
          symbol: symbol.symbol, aboveEma200: symbol.aboveEma200,
          recoveryPct: previousRecovery.get(symbol.symbol) ?? null, inWatchlist: watchlist.has(symbol.symbol),
          fundingRate: null, oiChangePct: null, venue: 'BINANCE',
        })) ?? [],
        opportunities: [],
      })
      for (const event of events) {
        if (this.storage.alerts.recordEvent(event)) {
          this.alertsDetected += 1
          this.storageWrites += 1
        }
      }
    } catch (error) {
      this.storageLastError = error instanceof Error ? error.message : String(error)
      this.storageWriteFailures += 1
      operationalLog('ERROR', 'storage.alert_evaluation_failed', { error: this.storageLastError })
    }
  }

  private persistAlwaysOnMarket(snapshot: AlwaysOnMarketSnapshot): void {
    if (!this.storage) return
    try {
      this.storage.marketSnapshots.save({
        id: `MARKET:${snapshot.computedAt}`, computedAt: snapshot.computedAt,
        stale: false, coverage: snapshot.coverage, payload: snapshot, createdAt: Date.now(),
      })
      this.storageWrites += 1
      this.storageLastError = null
    } catch (error) {
      this.storageLastError = error instanceof Error ? error.message : String(error)
      this.storageWriteFailures += 1
      operationalLog('ERROR', 'storage.market_persistence_failed', { error: this.storageLastError })
    }
  }

  private persistSnapshot(snapshot: CurrentModelSnapshot): void {
    if (!this.storage) return
    try {
      const existing = this.storage.events.get(snapshot.event.id)
      const anchors = Object.fromEntries(snapshot.assets.map((asset) => [asset.symbol, asset.crash]))
      this.storage.events.upsert({
        id: snapshot.event.id, eventOnsetAt: snapshot.event.eventOnsetAt,
        eventDetectedAt: snapshot.event.eventDetectedAt, stressPeakAt: snapshot.event.stressPeakAt,
        status: snapshot.event.status, coverage: snapshot.coverage,
        stressDiagnostics: {
          detection: snapshot.diagnostics.eventStartDiagnostic,
          peak: snapshot.diagnostics.stressPeakDiagnostic,
        },
        anchors, payload: snapshot.event, createdAt: existing?.createdAt ?? snapshot.computedAt,
        updatedAt: snapshot.computedAt, closedAt: snapshot.event.closedAt,
      })
      this.storageWrites += 1
      this.storage.stressDiagnostics.save({
        barOpenAt: snapshot.diagnostics.eventStartDiagnostic.barOpenAt,
        barCloseAt: snapshot.diagnostics.eventStartDiagnostic.barCloseAt,
        knownAt: snapshot.diagnostics.eventStartDiagnostic.knownAt,
        coveragePct: snapshot.diagnostics.eventStartDiagnostic.coveragePct,
        conditionsMet: snapshot.diagnostics.eventStartDiagnostic.conditionsMet,
        stressActive: snapshot.diagnostics.eventStartDiagnostic.stressActive,
        payload: snapshot.diagnostics.eventStartDiagnostic,
        createdAt: snapshot.computedAt,
      })
      this.storageWrites += 1
      this.storage.eventSnapshots.save(snapshot.event.id, 'OVERVIEW', snapshot.computedAt, snapshot.overview, snapshot.coverage)
      this.storageWrites += 1
      this.storage.eventSnapshots.save(snapshot.event.id, 'ROTATION', snapshot.computedAt, snapshot.assets, snapshot.coverage)
      this.storageWrites += 1
      this.storage.eventSnapshots.save(snapshot.event.id, 'MARKET_MAP', snapshot.computedAt, snapshot.marketMap, snapshot.coverage)
      this.storageWrites += 1
      this.storage.eventSymbols.saveMany(snapshot.event.id, snapshot.computedAt,
        [...snapshot.details].map(([symbol, detail]) => ({ symbol, payload: detail })), snapshot.coverage)
      this.storageWrites += 1
      this.storageLastError = null
    } catch (error) {
      this.storageLastError = error instanceof Error ? error.message : String(error)
      this.storageWriteFailures += 1
      operationalLog('ERROR', 'storage.snapshot_persistence_failed', { error: this.storageLastError })
    }
  }

  isInitialized(): boolean { return this.initialized }
  getActiveEvent(): MarketEvent | null { return this.current?.event.status === 'ACTIVE' ? this.current.event : null }
  getMarketSnapshot(): AlwaysOnMarketSnapshot {
    if (!this.initialized || !this.marketCurrent) throw new ModelNotReadyError()
    return this.marketCurrent
  }
  getMarketStructureStatus() { return this.marketStructure?.status() ?? null }
  getMarketStructureMarket() { return this.marketStructure?.market() ?? null }
  getMarketStructureSymbol(symbol: string) { return this.marketStructure?.symbol(symbol) ?? null }
  getSnapshot(): CurrentModelSnapshot {
    if (!this.initialized || !this.current) throw new ModelNotReadyError()
    return this.current
  }
  status() {
    const cache = this.cache.snapshot()
    return {
      ok: this.initialized && this.lastError === null,
      ready: this.initialized,
      modelReady: this.current !== null,
      building: this.building,
      lastError: this.lastError,
      computedAt: this.current?.computedAt ?? this.marketCurrent?.computedAt ?? null,
      diagnostics: this.current?.diagnostics ?? null,
      universe: { discovered: cache.ranking.length, loaded: cache.candles.size, failed: cache.failures.size, requests: cache.requestCount },
      noEventCandidate: this.noEventCandidate,
      storage: {
        enabled: this.storage !== null,
        lastError: this.storageLastError ?? cache.storageLastError,
      },
      marketStructure: this.marketStructure?.status() ?? null,
    }
  }

  operationalStatus() {
    return {
      rebuilds: {
        attempts: this.rebuildAttempts, successes: this.rebuildSuccesses, failures: this.rebuildFailures,
        lastStartedAt: this.lastRebuildStartedAt, lastCompletedAt: this.lastRebuildCompletedAt,
        lastDurationMs: this.lastRebuildDurationMs,
      },
      coverage: this.marketCurrent?.coverage ?? null,
      event: { activeId: this.getActiveEvent()?.id ?? null, detections: this.eventDetections, alertsDetected: this.alertsDetected },
      storage: { writes: this.storageWrites, writeFailures: this.storageWriteFailures, lastError: this.storageLastError },
    }
  }
}
