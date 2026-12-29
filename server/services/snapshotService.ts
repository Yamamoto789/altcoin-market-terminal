import { setImmediate as yieldToIO } from 'node:timers/promises'
import { decodeSnapshot } from '../storage/snapshotCodec.ts'
import type {
  MarketEvent, OverviewSnapshot, RecoveryAsset, SymbolDetail, UniverseCoverage,
} from '../../handoff/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { packCandles } from './candleTransfer.ts'
import { Worker } from 'node:worker_threads'
import type { WorkerResult } from './snapshotWorker.ts'
import { eventId, type AnalysisInput } from '../domain/analysis.ts'
import type { buildMarketMap } from '../domain/aggregates.ts'
import { median } from '../domain/statistics.ts'
import type { AlwaysOnMarketSnapshot } from '../domain/marketState.ts'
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
  details: Pick<ReadonlyMap<string, SymbolDetail>, 'get'>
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
  private controller = new AbortController()
  private inflight: Promise<void> | null = null
  private backfillRequired = false
  private pendingId: string | null = null
  private alertSymbols: import('../domain/alerts.ts').AlertSymbolState[] = []
  private closedThrough = 0
  private prior: AnalysisInput['prior']
  private readonly breadthHistory = new Map<number, OverviewSnapshot['breadth']>()

  constructor(
    private readonly cache: MarketDataCache,
    private readonly config: RecoveryModelConfig,
    private readonly storage: StorageRepositories | null = null,
    private readonly marketStructure: BinanceMarketStructureService | null = null,
  ) {}

  async start(): Promise<void> {
    if (!this.stopped) return
    this.stopped = false
    this.controller = new AbortController()
    const stored = this.storage?.events.list(1)[0]
    const lastMarket = this.storage?.marketSnapshots.latest()?.payload as { pending?: AnalysisInput['prior'] } | undefined
    if (stored?.status === 'CLOSED' && !stored.id.endsWith('-M') && this.config.eventStartAt === null) {
      this.closedThrough = stored.updatedAt
    }
    if (stored?.status === 'ACTIVE' && this.config.eventStartAt === null && !stored.id.endsWith('-M')) {
      const diagnostics = stored.stressDiagnostics as Pick<NonNullable<AnalysisInput['prior']>, 'detection' | 'peak'>
      if (diagnostics?.detection && diagnostics.peak) this.prior = {
        id: stored.id, onset: stored.eventOnsetAt, detected: stored.eventDetectedAt,
        asOf: stored.updatedAt, detection: diagnostics.detection, peak: diagnostics.peak,
      }
    }
    const pending = lastMarket?.pending
    if (pending && this.config.eventStartAt === null && !pending.id.endsWith('-M') &&
        pending.asOf >= (stored?.updatedAt ?? 0) && pending.detected > this.closedThrough) {
      this.prior = pending
      this.pendingId = pending.id
    }
    this.cache.retainEvent(this.config.eventStartAt ?? this.prior?.onset ?? null)
    this.inflight = this.refresh()
    await this.inflight
  }

  private expireUnrecoverableEvent(now: number): void {
    const prior = this.prior
    if (!prior || this.config.eventStartAt !== null || this.cache.canRetainEvent(prior.onset, now)) return
    // End tracking at the last observation, without claiming a recovery.
    // A pending successor can also have displaced an older active archive.
    const stored = this.storage?.events.list(1)[0]
    if (stored?.status === 'ACTIVE' && stored.eventDetectedAt <= prior.detected) {
      this.storage!.events.upsert({
        ...stored, status: 'CLOSED', closedAt: stored.updatedAt,
        payload: { ...(stored.payload as MarketEvent), status: 'CLOSED', closedAt: stored.updatedAt, closeReason: 'HISTORY_LIMIT' },
      })
      this.storageWrites += 1
    }
    this.closedThrough = Math.max(this.closedThrough, prior.asOf)
    this.current = null
    this.prior = undefined
    this.pendingId = null
    this.backfillRequired = false
    this.cache.retainEvent(null)
  }

  private async refresh(): Promise<void> {
    try {
      this.expireUnrecoverableEvent(Date.now())
      await this.cache.refreshIncremental(this.controller.signal)
      if (this.stopped) return
      if (!this.tickerTimer) {
        this.marketStructure?.start()
        this.tickerTimer = setInterval(() => void this.cache.refreshTickers().catch(() => {
          operationalLog('ERROR', 'snapshot.tickers_failed', {})
        }), this.config.tickerRefreshMs)
      }
      await this.rebuild()
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      operationalLog('ERROR', 'snapshot.refresh_failed', { error: this.lastError })
    } finally {
      if (!this.stopped) {
        const step = this.config.intervalMs
        const next = step - Date.now() % step + this.config.refreshDelayMs
        const delay = this.lastError || this.backfillRequired ? Math.min(60_000, next) : next
        this.modelTimer = setTimeout(() => { this.inflight = this.refresh() }, delay)
      }
    }
  }

  stop(): void {
    this.stopped = true
    this.controller.abort()
    if (this.modelTimer) clearTimeout(this.modelTimer)
    if (this.tickerTimer) clearInterval(this.tickerTimer)
    this.tickerTimer = null
    this.marketStructure?.stop()
  }

  async settle(): Promise<void> { await Promise.all([this.inflight, this.marketStructure?.settle()]) }

  private async compute(input: AnalysisInput): Promise<WorkerResult> {
    const candles = new Map<string, ArrayBuffer>()
    let deadline = performance.now() + 6
    for (const [symbol, series] of input.candles) {
      candles.set(symbol, packCandles(series))
      if (performance.now() >= deadline) {
        await yieldToIO()
        deadline = performance.now() + 6
      }
    }
    return new Promise((resolve, reject) => {
      // Node 26 strips types natively. Keep CLI/test flags out of the worker.
      const worker = new Worker(new URL('./snapshotWorker.ts', import.meta.url), {
        workerData: { input: { ...input, candles }, config: this.config },
        transferList: [...candles.values()], execArgv: [],
      })
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', code => reject(new Error(`Analysis worker exited before returning a snapshot (${code})`)))
    })
  }

  async rebuild(): Promise<CurrentModelSnapshot | null> {
    if (this.building) return this.current
    this.building = true
    const started = Date.now()
    this.rebuildAttempts += 1
    this.lastRebuildStartedAt = started
    const previousMarket = this.marketCurrent
    try {
      this.expireUnrecoverableEvent(started)
      const previousId = this.pendingId ?? this.prior?.id ?? null
      const cached = this.cache.snapshot()
      const step = this.config.intervalMs
      const expected = Math.floor(started / step) * step - 1
      for (const [symbol, series] of cached.candles) {
        if (series.at(-1)?.closeTime !== expected || cached.failures.has(symbol)) {
          cached.candles.delete(symbol)
          if (!cached.failures.has(symbol)) cached.failures.set(symbol, 'stale candle')
        }
      }
      this.marketStructure?.ingestTakerFromCache()
      const result = await this.compute({
        ranking: cached.ranking, candles: cached.candles, tickers: cached.tickers,
        failures: cached.failures, prior: this.prior,
      })
      const { market } = result
      if (result.kind === 'unavailable' || market.computedAt !== expected || cached.universeError) {
        this.lastError = cached.universeError ?? 'Insufficient aligned closed candles'
        this.rebuildFailures += 1
        return this.current
      }
      const computedAt = market.computedAt
      this.marketCurrent = market
      this.initialized = true
      this.lastError = null
      this.noEventCandidate = result.kind === 'none' ? result.worst : null
      this.rebuildSuccesses += 1
      this.backfillRequired = false
      this.pendingId = null
      if (result.kind === 'none' || result.analysis.eventDetectedAt <= this.closedThrough ||
          (!result.analysis.manualEvent && !this.cache.canRetainEvent(result.analysis.eventStart, started))) {
        this.current = null
        this.prior = undefined
        this.persistAlwaysOnMarket(market)
        this.cache.retainEvent(null)
        this.evaluateAndPersistAlerts(market, null, previousMarket, previousId)
        return null
      }
      const { analysis } = result
      const id = analysis.assets[0]?.eventId ?? eventId(analysis.eventStart, analysis.manualEvent)
      this.prior = {
        id, onset: analysis.eventStart, detected: analysis.eventDetectedAt, asOf: computedAt,
        detection: analysis.eventStartDiagnostic, peak: analysis.stressPeakDiagnostic,
      }
      this.cache.retainEvent(analysis.eventStart)
      if (previousId !== id) this.eventDetections += 1
      if (result.kind === 'pending') {
        this.backfillRequired = previousId !== id && analysis.coverage.excluded.some(row => row.reason === 'insufficient pre-crash history')
        this.pendingId = id
        this.persistAlwaysOnMarket(market, this.prior)
        this.current = null
        this.evaluateAndPersistAlerts(market, null, previousMarket, previousId)
        return null
      }
      this.persistAlwaysOnMarket(market)
      const { event, overview, marketMap, details } = result
      const hourAgo = computedAt - 3_600_000
      const old = this.breadthHistory.get(hourAgo) ??
        (this.storage?.eventSnapshots.overviewAt(event.id, hourAgo) as OverviewSnapshot | null)?.breadth
      if (old?.eventId === event.id) for (const metric of overview.breadth.metrics) {
        const baseline = old.metrics.find(row => row.key === metric.key)
        if (baseline) metric.delta1hPp = metric.pct - baseline.pct
      }
      for (const t of this.breadthHistory.keys()) if (t <= hourAgo) this.breadthHistory.delete(t)
      this.breadthHistory.set(computedAt, overview.breadth)
      const next: CurrentModelSnapshot = {
        event, assets: analysis.assets, overview, marketMap, coverage: analysis.coverage, computedAt,
        details: { get(symbol) {
          const json = details.get(symbol)
          return json === undefined ? undefined : decodeSnapshot(json) as SymbolDetail
        } },
        diagnostics: {
          discovered: cached.ranking.length, requested: analysis.coverage.requested, computed: analysis.coverage.computed,
          excluded: analysis.coverage.requested - analysis.coverage.computed, requestCount: cached.requestCount,
          durationMs: Date.now() - started, detectorMedianDrawdownPct: analysis.detectedMedianDrawdownPct, manualEvent: analysis.manualEvent,
          eventStartDiagnostic: analysis.eventStartDiagnostic, stressPeakDiagnostic: analysis.stressPeakDiagnostic,
        },
      }
      this.current = next
      if (event.status === 'CLOSED') {
        this.closedThrough = computedAt
        this.prior = undefined
        this.cache.retainEvent(null)
      }
      this.persistSnapshot(next, details)
      this.evaluateAndPersistAlerts(market, next, previousMarket, previousId)
      operationalLog('INFO', 'snapshot.completed', {
        event: event.id, computedSymbols: next.diagnostics.computed,
        modelDurationMs: next.diagnostics.durationMs, snapshotTimestamp: computedAt,
        medianRecovery: median(next.assets.map(asset => asset.recovery.recoveryPct)),
      })
      return next
    } catch (error) {
      this.rebuildFailures += 1
      this.lastError = error instanceof Error ? error.message : String(error)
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
    previousId: string | null,
  ): void {
    if (!this.storage) return
    try {
      const watchlist = new Set(this.storage.watchlists.get())
      const recovery = new Map(model?.assets.map((asset) => [asset.symbol, asset.recovery.recoveryPct]) ?? [])
      const symbols = market.symbols.map((symbol) => {
          const structure = this.marketStructure?.state(symbol.symbol)
          return {
            symbol: symbol.symbol, aboveEma200: symbol.aboveEma200,
            recoveryPct: recovery.get(symbol.symbol) ?? null, inWatchlist: watchlist.has(symbol.symbol),
            fundingRate: structure?.funding.stale ? null : structure?.funding.rate ?? null,
            oiChangePct: structure?.openInterest.stale ? null : structure?.openInterest.changePct ?? null, venue: 'BINANCE' as const,
          }
        })
      const events = evaluateAlertRules(this.storage.alerts.listRules(true).filter(rule => rule.type !== 'WATCHLIST_CONDITION'), {
        evaluatedAt: market.computedAt,
        activeEventId: model?.event.status === 'ACTIVE' ? model.event.id : this.pendingId,
        previousActiveEventId: previousId,
        marketStressActive: market.status.stress.status === 'ACTIVE',
        previousMarketStressActive: previousMarket?.status.stress.status === 'ACTIVE',
        symbols, previousSymbols: this.alertSymbols,
        opportunities: [],
      })
      this.alertSymbols = symbols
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

  private persistAlwaysOnMarket(snapshot: AlwaysOnMarketSnapshot, pending?: AnalysisInput['prior']): void {
    if (!this.storage) return
    try {
      this.storage.marketSnapshots.save({
        id: `MARKET:${snapshot.computedAt}`, computedAt: snapshot.computedAt,
        stale: false, coverage: snapshot.coverage, payload: pending ? { ...snapshot, pending } : snapshot, createdAt: Date.now(),
      })
      this.storageWrites += 1
      this.storageLastError = null
    } catch (error) {
      this.storageLastError = error instanceof Error ? error.message : String(error)
      this.storageWriteFailures += 1
      operationalLog('ERROR', 'storage.market_persistence_failed', { error: this.storageLastError })
    }
  }

  private persistSnapshot(snapshot: CurrentModelSnapshot, details: ReadonlyMap<string, string>): void {
    const storage = this.storage
    if (!storage) return
    try {
      // Archive only the structure observed for this bar at publication time.
      // The observation time can be later than the close, so retain both.
      const capturedAt = Date.now()
      const rows = snapshot.assets.flatMap(({ symbol }) => {
        const state = this.marketStructure?.state(symbol)
        return state && state.window.endAt === snapshot.computedAt && state.price.endKnownAt === snapshot.computedAt
          && state.evaluatedAt >= snapshot.computedAt && state.evaluatedAt <= capturedAt ? [state] : []
      })
      storage.transaction(() => {
        const previous = storage.events.list(1)[0]
        if (previous?.status === 'ACTIVE' && previous.id !== snapshot.event.id &&
            previous.eventDetectedAt < snapshot.event.eventDetectedAt) {
          const closedAt = snapshot.event.eventDetectedAt
          storage.events.upsert({
            ...previous, status: 'CLOSED', closedAt, updatedAt: closedAt,
            payload: { ...(previous.payload as MarketEvent), status: 'CLOSED', closedAt },
          })
        }
        const existing = storage.events.get(snapshot.event.id)
        const anchors = Object.fromEntries(snapshot.assets.map((asset) => [asset.symbol, asset.crash]))
        storage.events.upsert({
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
        storage.stressDiagnostics.save({
          barOpenAt: snapshot.diagnostics.eventStartDiagnostic.barOpenAt,
          barCloseAt: snapshot.diagnostics.eventStartDiagnostic.barCloseAt,
          knownAt: snapshot.diagnostics.eventStartDiagnostic.knownAt,
          coveragePct: snapshot.diagnostics.eventStartDiagnostic.coveragePct,
          conditionsMet: snapshot.diagnostics.eventStartDiagnostic.conditionsMet,
          stressActive: snapshot.diagnostics.eventStartDiagnostic.stressActive,
          payload: snapshot.diagnostics.eventStartDiagnostic,
          createdAt: snapshot.computedAt,
        })
        storage.eventSnapshots.save(snapshot.event.id, 'STRUCTURE', snapshot.computedAt, {
          capturedAt, rows, barCloseAt: snapshot.computedAt,
        }, { requested: snapshot.assets.length, computed: rows.length })
        storage.eventSnapshots.save(snapshot.event.id, 'OVERVIEW', snapshot.computedAt, snapshot.overview, snapshot.coverage)
        storage.eventSnapshots.save(snapshot.event.id, 'ROTATION', snapshot.computedAt, snapshot.assets, snapshot.coverage)
        storage.eventSnapshots.save(snapshot.event.id, 'MARKET_MAP', snapshot.computedAt, snapshot.marketMap, snapshot.coverage)
        storage.eventSymbols.saveEncoded(snapshot.event.id, snapshot.computedAt, details, snapshot.coverage)
      })
      this.storageWrites += 7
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
    const age = Date.now() - (this.marketCurrent?.computedAt ?? 0)
    const fresh = this.initialized && this.lastError === null &&
      age >= 0 && age <= this.config.intervalMs + 300_000
    return {
      ok: fresh,
      pendingEventId: this.pendingId,
      eventHistoryLimited: cache.historyLimited ?? false,
      lastRebuiltAt: this.lastRebuildCompletedAt,
      ready: fresh,
      modelReady: fresh && this.current !== null,
      building: this.building,
      lastError: this.lastError,
      computedAt: this.current?.computedAt ?? this.marketCurrent?.computedAt ?? null,
      diagnostics: this.current?.diagnostics ?? null,
      universe: { discovered: cache.ranking.length, loaded: cache.ranking.filter(item => cache.candles.has(item.symbol)).length, failed: cache.failures.size, requests: cache.requestCount },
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
