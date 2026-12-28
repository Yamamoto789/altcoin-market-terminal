export type VenueId = 'BINANCE' | 'OKX' | 'BYBIT' | 'HYPERLIQUID'

export type VenueHealthState = 'CONNECTED' | 'DEGRADED' | 'STALE' | 'DISCONNECTED' | 'UNSUPPORTED'

export interface InstrumentRecord {
  id: number
  canonicalId: string
  venue: VenueId
  venueSymbol: string
  base: string
  quote: string
  settleAsset: string
  marketType: string
  contractType: string
  contractMultiplier: number | null
  priceTick: number | null
  quantityStep: number | null
  status: string
  metadata: Record<string, unknown> | null
  firstSeenAt: number
  lastSeenAt: number
}

export interface InstrumentUpsert extends Omit<InstrumentRecord, 'id' | 'firstSeenAt'> {
  firstSeenAt?: number
}

export interface Candle15mRecord {
  instrumentId: number
  openAt: number
  closeAt: number
  open: number
  high: number
  low: number
  close: number
  baseVolume: number
  quoteVolume: number
  takerBuyBase: number
  takerBuyQuote?: number
  tradeCount: number | null
  knownAt: number
  ingestedAt: number
}

export interface StoredEvent {
  id: string
  eventOnsetAt: number
  eventDetectedAt: number
  stressPeakAt: number
  status: 'ACTIVE' | 'CLOSED'
  coverage: unknown
  stressDiagnostics: unknown
  anchors: unknown
  payload: unknown
  createdAt: number
  updatedAt: number
  closedAt: number | null
}

export interface MarketStructureObservation {
  instrumentId: number
  venue: VenueId
  observationType: 'OPEN_INTEREST' | 'FUNDING' | 'LIQUIDATION' | 'TAKER_FLOW' | 'STATE'
  exchangeTimestamp: number | null
  intervalStart: number | null
  intervalEnd: number | null
  knownAt: number
  ingestedAt: number
  value: unknown
  quality: unknown
}

export interface VenueHealthObservation {
  venue: VenueId
  observedAt: number
  state: VenueHealthState
  lastSuccessfulAt: number | null
  failureCount: number
  details: unknown
}

export interface DataCoverageInterval {
  id: string
  venue: VenueId
  feed: 'LIQUIDATION'
  startedAt: number
  endedAt: number | null
  details: unknown
}

export interface OpportunitySnapshot {
  id: string
  kind: 'CROSS_EXCHANGE' | 'FUNDING' | 'BASIS'
  canonicalAsset: string
  computedAt: number
  classification: 'THEORETICAL' | 'ACTIONABLE'
  grossEdgePct: number | null
  netEdgePct: number | null
  stale: boolean
  payload: unknown
  quality: unknown
}

export interface RetentionPolicy {
  candleBefore: number
  marketStructureBefore: number
  liquidationBefore: number
  venueHealthBefore: number
  stressDiagnosticBefore: number
  batchSize: number
}

export interface RetentionResult {
  startedAt: number
  completedAt: number
  deleted: {
    candles: number
    marketStructure: number
    liquidations: number
    venueHealth: number
    stressDiagnostics: number
    marketSnapshots: number
  }
}

export type AlertRuleType =
  | 'MARKET_STRESS_EVENT_DETECTED'
  | 'SYMBOL_CROSSES_EMA200'
  | 'SYMBOL_RECOVERY_THRESHOLD'
  | 'WATCHLIST_CONDITION'
  | 'FUNDING_EXTREME'
  | 'OI_REGIME_CHANGE'
  | 'CROSS_EXCHANGE_OPPORTUNITY'

export interface AlertRule {
  id: string
  type: AlertRuleType
  enabled: boolean
  symbol: string | null
  venue: VenueId | null
  parameters: Record<string, unknown>
  createdAt: number
  updatedAt: number
}

export interface AlertEvent {
  id: string
  ruleId: string | null
  type: AlertRuleType
  symbol: string | null
  venue: VenueId | null
  status: 'TRIGGERED' | 'ACKNOWLEDGED'
  payload: Record<string, unknown>
  createdAt: number
  triggeredAt: number
  acknowledgedAt: number | null
}

export interface StorageRepositories {
  readonly schemaVersion: number
  transaction<T>(operation: () => T): T
  instruments: import('./repositories/coreRepositories.ts').InstrumentRepository
  exchangeMetadata: import('./repositories/coreRepositories.ts').ExchangeMetadataRepository
  candles: import('./repositories/coreRepositories.ts').CandleRepository
  marketSnapshots: import('./repositories/coreRepositories.ts').MarketSnapshotRepository
  stressDiagnostics: import('./repositories/coreRepositories.ts').StressDiagnosticRepository
  events: import('./repositories/coreRepositories.ts').EventRepository
  eventSnapshots: import('./repositories/coreRepositories.ts').EventSnapshotRepository
  eventSymbols: import('./repositories/coreRepositories.ts').EventSymbolRepository
  watchlists: import('./repositories/coreRepositories.ts').WatchlistRepository
  marketStructure: import('./repositories/coreRepositories.ts').MarketStructureRepository
  venueHealth: import('./repositories/coreRepositories.ts').VenueHealthRepository
  coverageIntervals: import('./repositories/coreRepositories.ts').DataCoverageIntervalRepository
  opportunities: import('./repositories/coreRepositories.ts').OpportunityRepository
  alerts: import('./repositories/coreRepositories.ts').AlertRepository
  maintenance: import('./repositories/coreRepositories.ts').MaintenanceRepository
}
