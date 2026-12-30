import { buildRelativeValueSnapshot } from '../domain/relativeValue.ts'
import {
  opportunityScannerConfigFromEnv, scanOpportunities,
  type BasisOpportunity, type CrossExchangeOpportunity, type FundingOpportunity,
  type OpportunityScanSnapshot, type OpportunityScannerConfig,
} from '../domain/opportunityScanner.ts'
import type { StorageRepositories } from '../storage/types.ts'
import type { MultiVenueFeedManager } from '../venues/feedManager.ts'
import { evaluateAlertRules, type AlertOpportunityState } from '../domain/alerts.ts'
import { venueMath } from '../compute/venueMath.ts'

export type OpportunityKind = 'CROSS_EXCHANGE' | 'FUNDING' | 'BASIS'

const emptySnapshot = (): OpportunityScanSnapshot => ({
  computedAt: 0, stale: true,
  coverage: { relativePairs: 0, crossExchange: 0, actionable: 0, funding: 0, basis: 0 },
  crossExchange: [], funding: [], basis: [],
})

export class OpportunityService {
  private readonly math = venueMath()
  private current = emptySnapshot()
  private timer: ReturnType<typeof setInterval> | null = null
  private lastError: string | null = null
  private readonly signatures = new Map<string, string>()
  private readonly lastObserved = new Map<string, AlertOpportunityState>()
  private calculationAttempts = 0
  private calculationSuccesses = 0
  private calculationFailures = 0
  private lastDurationMs: number | null = null
  private persistedWrites = 0
  private storageWriteFailures = 0
  private alertsDetected = 0

  constructor(
    private readonly venueFeeds: MultiVenueFeedManager,
    private readonly storage: StorageRepositories | null = null,
    private readonly config: OpportunityScannerConfig = opportunityScannerConfigFromEnv(),
    private readonly refreshMs = 1_000,
  ) {}

  start(): void {
    if (this.timer) return
    this.rebuild()
    this.timer = setInterval(() => this.rebuild(), this.refreshMs)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  rebuild(): OpportunityScanSnapshot {
    const startedAt = Date.now()
    this.calculationAttempts += 1
    try {
      const feeds = this.venueFeeds.snapshot()
      this.current = scanOpportunities(buildRelativeValueSnapshot(feeds, {}, this.math), feeds, this.config, this.math)
      this.persistChanged()
      this.evaluateAlerts()
      this.lastError = null
      this.calculationSuccesses += 1
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.calculationFailures += 1
      this.current = emptySnapshot()
    } finally {
      this.lastDurationMs = Date.now() - startedAt
    }
    return this.current
  }

  snapshot(): OpportunityScanSnapshot { return this.current }

  list(kind: 'CROSS_EXCHANGE'): CrossExchangeOpportunity[]
  list(kind: 'FUNDING'): FundingOpportunity[]
  list(kind: 'BASIS'): BasisOpportunity[]
  list(kind: OpportunityKind): CrossExchangeOpportunity[] | FundingOpportunity[] | BasisOpportunity[]
  list(kind: OpportunityKind): CrossExchangeOpportunity[] | FundingOpportunity[] | BasisOpportunity[] {
    if (kind === 'CROSS_EXCHANGE') return this.current.crossExchange
    if (kind === 'FUNDING') return this.current.funding
    return this.current.basis
  }

  status() {
    return {
      running: this.timer !== null,
      computedAt: this.current.computedAt || null,
      stale: this.current.stale,
      coverage: this.current.coverage,
      lastError: this.lastError,
      targetNotional: this.config.targetNotional,
      holdingMinutes: this.config.holdingMinutes ?? 60,
      notionals: this.config.notionals,
      feeSources: Object.fromEntries(Object.entries(this.config.fees).map(([venue, fee]) => [venue, fee.source])),
      operations: {
        calculations: { attempts: this.calculationAttempts, successes: this.calculationSuccesses, failures: this.calculationFailures,
          lastDurationMs: this.lastDurationMs },
        storage: { writes: this.persistedWrites, writeFailures: this.storageWriteFailures },
        alertsDetected: this.alertsDetected,
        computeEngine: this.math.engine,
      },
    }
  }

  private persistChanged(): void {
    if (!this.storage) return
    const rows = [...this.current.crossExchange, ...this.current.funding, ...this.current.basis]
    for (const row of rows) {
      const grossEdgePct = row.kind === 'CROSS_EXCHANGE' ? row.grossEdgePct
        : row.kind === 'FUNDING' ? row.fundingDifferential === null ? null : row.fundingDifferential * 100
          : row.basisPct
      const netEdgePct = row.kind === 'CROSS_EXCHANGE' ? row.netEdgePct : null
      const signature = JSON.stringify([row.classification, grossEdgePct, netEdgePct, row.riskFlags,
        row.kind === 'CROSS_EXCHANGE' ? row.roundTrip : null])
      if (signature === this.signatures.get(row.id)) continue
      try {
        this.storage.opportunities.save({
          id: row.id, kind: row.kind, canonicalAsset: row.asset, computedAt: row.updatedAt,
          classification: row.classification, grossEdgePct, netEdgePct,
          stale: this.current.stale, payload: row, quality: { riskFlags: row.riskFlags },
        })
        this.signatures.set(row.id, signature)
        this.persistedWrites += 1
      } catch (error) {
        this.storageWriteFailures += 1
        throw error
      }
    }
  }

  private alertOpportunities(snapshot: OpportunityScanSnapshot): AlertOpportunityState[] {
    return snapshot.crossExchange.map((row) => ({
      id: row.id, symbol: row.symbol, venueA: row.venueA, venueB: row.venueB,
      netEdgePct: row.netEdgePct, actionable: row.classification === 'ACTIONABLE',
    }))
  }

  private evaluateAlerts(): void {
    if (!this.storage || this.current.computedAt === 0) return
    const opportunities = this.alertOpportunities(this.current)
    const events = evaluateAlertRules(this.storage.alerts.listRules(true), {
      evaluatedAt: this.current.computedAt,
      activeEventId: null, previousActiveEventId: null,
      marketStressActive: false, previousMarketStressActive: false,
      symbols: [], previousSymbols: [],
      opportunities, previousOpportunities: [...this.lastObserved.values()],
    })
    for (const event of events) {
      if (this.storage.alerts.recordEvent(event)) {
        this.alertsDetected += 1
        this.persistedWrites += 1
      }
    }
    // A stale or missing book is not evidence that the edge fell below a threshold.
    for (const row of opportunities) {
      if (row.netEdgePct !== null) this.lastObserved.set(row.id, row)
    }
  }
}

export function parseOpportunityKind(value: string): OpportunityKind | null {
  const normalized = value.trim().toUpperCase().replaceAll('-', '_')
  return normalized === 'CROSS_EXCHANGE' || normalized === 'FUNDING' || normalized === 'BASIS' ? normalized : null
}
