import { buildRelativeValueSnapshot } from '../domain/relativeValue.ts'
import {
  opportunityScannerConfigFromEnv, scanOpportunities,
  type BasisOpportunity, type CrossExchangeOpportunity, type FundingOpportunity,
  type OpportunityScanSnapshot, type OpportunityScannerConfig,
} from '../domain/opportunityScanner.ts'
import type { StorageRepositories } from '../storage/types.ts'
import type { MultiVenueFeedManager } from '../venues/feedManager.ts'

export type OpportunityKind = 'CROSS_EXCHANGE' | 'FUNDING' | 'BASIS'

const emptySnapshot = (): OpportunityScanSnapshot => ({
  computedAt: 0, stale: true,
  coverage: { relativePairs: 0, crossExchange: 0, actionable: 0, funding: 0, basis: 0 },
  crossExchange: [], funding: [], basis: [],
})

export class OpportunityService {
  private current = emptySnapshot()
  private timer: ReturnType<typeof setInterval> | null = null
  private lastError: string | null = null
  private readonly signatures = new Map<string, string>()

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
    try {
      const feeds = this.venueFeeds.snapshot()
      this.current = scanOpportunities(buildRelativeValueSnapshot(feeds), feeds, this.config)
      this.persistChanged()
      this.lastError = null
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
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
      notionals: this.config.notionals,
      feeSources: Object.fromEntries(Object.entries(this.config.fees).map(([venue, fee]) => [venue, fee.source])),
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
      const signature = JSON.stringify([row.classification, grossEdgePct, netEdgePct, row.riskFlags])
      if (signature === this.signatures.get(row.id)) continue
      this.signatures.set(row.id, signature)
      this.storage.opportunities.save({
        id: row.id, kind: row.kind, canonicalAsset: row.asset, computedAt: row.updatedAt,
        classification: row.classification, grossEdgePct, netEdgePct,
        stale: this.current.stale, payload: row, quality: { riskFlags: row.riskFlags },
      })
    }
  }
}

export function parseOpportunityKind(value: string): OpportunityKind | null {
  const normalized = value.trim().toUpperCase().replaceAll('-', '_')
  return normalized === 'CROSS_EXCHANGE' || normalized === 'FUNDING' || normalized === 'BASIS' ? normalized : null
}
