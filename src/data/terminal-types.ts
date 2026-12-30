import type { MarketEvent, Snapshot, UniverseCoverage } from '@contracts/types'

export type VenueId = 'BINANCE' | 'OKX' | 'BYBIT' | 'HYPERLIQUID'
export type QualityState = 'FRESH' | 'STALE' | 'MISSING' | 'PARTIAL' | 'FUTURE_TIMESTAMP' | 'UNSUPPORTED'
export type MarketStructureState = 'RISK_REBUILD' | 'SHORT_COVERING' | 'LEVERAGED_CHASE' | 'FAILED_RECOVERY' | 'NEUTRAL' | 'INCOMPLETE'
export type OpportunityKind = 'CROSS_EXCHANGE' | 'FUNDING' | 'BASIS'
export type OpportunityClassification = 'THEORETICAL' | 'ACTIONABLE'

export interface NullableDistribution { median: number | null; p25: number | null; p10: number | null }
export interface AlwaysOnSymbol {
  symbol: string; base: string; lastClose: number; lastClosedAt: number
  returnsPct: { m15: number | null; h1: number | null; h6: number | null; h24: number | null }
  drawdown6hPct: number | null; ema20: number | null; ema200: number | null
  aboveEma20: boolean | null; aboveEma200: boolean | null; ema20AboveEma200: boolean | null
  distanceFromEma20Pct: number | null; distanceFromEma200Pct: number | null
  quoteVolume24h: number | null; closedCandleQuoteVolume24h: number | null
  takerBuyRatio24h: number | null; takerImbalance24h: number | null
  dataQuality: { candleCount: number; missing: string[]; tickerAvailable: boolean; ema20Available: boolean; ema200Available: boolean }
}
export interface AlwaysOnMarketStatus {
  regimeV2?: import('../../handoff/regime').MarketRegimeV2
  universeSize: number; computedSymbols: number; coveragePct: number
  returnsPct: { m15: NullableDistribution; h1: NullableDistribution; h6: NullableDistribution; h24: NullableDistribution }
  drawdown6hPct: NullableDistribution
  ema: { coverage: number; aboveEma20Pct: number | null; aboveEma200Pct: number | null; ema20AboveEma200Pct: number | null; medianDistanceFromEma20Pct: number | null; medianDistanceFromEma200Pct: number | null }
  volume: { tickerCoverage: number; aggregateQuoteVolume24h: number | null; medianQuoteVolume24h: number | null; aggregateClosedCandleQuoteVolume24h: number | null }
  takerFlow: { coverage: number; aggregateTakerBuyRatio24h: number | null; aggregateTakerImbalance24h: number | null }
  stress: { status: 'ACTIVE' | 'INACTIVE' | 'UNAVAILABLE'; conditionCount: number | null; minimumConditions: number; candidate: StressDiagnostic | null }
}
export interface StressDiagnostic { barOpenAt: number; barCloseAt: number; knownAt: number; coveragePct: number; conditionsMet: number; stressActive: boolean; medianDrawdownPct?: number }
export interface MarketBreadthSnapshot {
  belowReturnThresholds: { thresholdPct: number; count: number; pct: number | null }[]
  belowDrawdownThresholds: { thresholdPct: number; count: number; pct: number | null }[]
  aboveEma20: { count: number; universeSize: number; pct: number | null }
  aboveEma200: { count: number; universeSize: number; pct: number | null }
  ema20AboveEma200: { count: number; universeSize: number; pct: number | null }
}
export interface MarketStressSnapshot { current: StressDiagnostic | null; recent: StressDiagnostic[]; minimumCoveragePct: number; thresholds: Record<string, unknown> }

export interface StructureResult {
  symbol: string; state: MarketStructureState; evaluatedAt: number
  price: { changePct: number | null; stale: boolean }
  openInterest: { changePct: number | null; stale: boolean }
  funding: { rate: number | null; change: number | null; condition: string; intervalHours: number | null; nextFundingTime: number | null; stale: boolean }
  liquidations: { longNotional: number | null; shortNotional: number | null; imbalance: number | null; shortToQuoteVolumePct: number | null; coverage: 'FULL' | 'PARTIAL' | 'NONE' }
  takerFlow: { buyRatio: number | null; imbalance: number | null; stale: boolean }
  reasonCodes: string[]
  dataQuality: { completeness: number; confidence: string; criticalInputsComplete: boolean; stale: boolean; missingFields: string[]; staleFields: string[]; liquidationCoverage: 'FULL' | 'PARTIAL' | 'NONE'; confidenceMeaning: 'DATA_COMPLETENESS_ONLY' }
}
export interface ArchivedStructure {
  barCloseAt: number
  capturedAt: number
  rows: StructureResult[]
}
export interface StructureMarket { computedAt: number | null; thresholds: Record<string, number>; coverage: { requested: number; computed: number; complete: number; incomplete: number; averageCompleteness: number }; stateCounts: Partial<Record<MarketStructureState, number>>; confidenceMeaning: 'DATA_COMPLETENESS_ONLY'; rows: StructureResult[] }
export interface StructureDetail { symbol: string; state: StructureResult | null; openInterest: unknown[]; fundingHistory: unknown[]; currentFunding: unknown; liquidations: { raw: unknown[] }; takerFlow: unknown }

export interface RelativeDirection { buyVenue: VenueId; sellVenue: VenueId; buyAsk: number | null; sellBid: number | null; rawSpread: number | null; executableSpreadPct: number | null }
export interface RelativeComparison {
  asset: string; venueA: VenueId; venueB: VenueId; instrumentA: string; instrumentB: string
  quoteA: string; quoteB: string; settleA: string; settleB: string
  midA: number | null; midB: number | null; fairValue: number | null
  rawMidSpreadPct: number | null; directions: [RelativeDirection, RelativeDirection]; bestDirection: RelativeDirection | null
  funding: { rateA: number | null; rateB: number | null; intervalHoursA: number | null; intervalHoursB: number | null; nextFundingAtA: number | null; nextFundingAtB: number | null; differential: number | null; annualizedPctA: number | null; annualizedPctB: number | null; annualizedDifferentialPct: number | null; windowMismatch: boolean | null }
  quoteAgeMs: { venueA: number | null; venueB: number | null }; executableInputs: boolean
  quality: { status: 'GOOD' | 'PARTIAL' | 'UNUSABLE'; issues: string[] }; computedAt: number
}
export interface RelativeValueSnapshot { computedAt: number; stale: boolean; coverage: { perpetualFeeds: number; assets: number; possiblePairs: number; computedPairs: number; executablePairs: number }; fairValues: unknown[]; comparisons: RelativeComparison[] }

export interface DepthExecution { requestedNotional: number; executedNotional: number; baseQuantity: number; vwap: number | null; topPrice: number | null; slippagePct: number | null; capacityNotional: number; sufficientLiquidity: boolean; levelsConsumed: number }
export interface DepthTier { notional: number; buy: DepthExecution; sell: DepthExecution; sufficientLiquidity: boolean; totalSlippagePct: number | null }
export interface CrossOpportunity {
  id: string; kind: 'CROSS_EXCHANGE'; classification: OpportunityClassification; asset: string; symbol: string
  venueA: VenueId; venueB: VenueId; direction: { buyVenue: VenueId; sellVenue: VenueId }
  entry: { buyAsk: number | null; sellBid: number | null }; rawBasisPct: number | null; grossEdgePct: number | null
  feePct: { buy: number | null; sell: number | null; total: number | null; source: Partial<Record<VenueId, string>> }
  entryNetEdgePct: number | null
  roundTrip: {
    holdingMinutes: number; convergencePrice: number; exitSpreadAndImpactPct: number
    exitFeesPct: number | null; fundingCostPct: number | null; failedHedgeLossPct: number | null
    netEdgePct: number | null
  } | null
  expectedSlippagePct: number | null; netEdgePct: number | null; targetNotional: number; availableDepth: number | null
  depth: DepthTier[]; funding: Record<string, number | boolean | null>; quoteAgeMs: { buy: number | null; sell: number | null }
  dataFresh: boolean; riskFlags: string[]; liquidityUsd: number; riskClass: string; updatedAt: number
}
export interface FundingOpportunity { id: string; kind: 'FUNDING'; classification: 'THEORETICAL'; asset: string; symbol: string; longVenue: VenueId | null; shortVenue: VenueId | null; fundingByVenue: Partial<Record<VenueId, number | null>>; intervalHoursByVenue: Partial<Record<VenueId, number | null>>; nextFundingAtByVenue: Partial<Record<VenueId, number | null>>; fundingDifferential: number | null; annualizedDifferentialPct: number | null; windowMismatch: boolean | null; riskFlags: string[]; riskClass: 'MED' | 'HIGH'; liquidityUsd: number; updatedAt: number }
export interface BasisOpportunity { id: string; kind: 'BASIS'; classification: 'THEORETICAL'; asset: string; symbol: string; venue: VenueId; midPrice: number | null; fairValue: number | null; basisPct: number | null; referenceExecutable: false; riskFlags: string[]; riskClass: 'HIGH'; liquidityUsd: number; updatedAt: number }
export type Opportunity = CrossOpportunity | FundingOpportunity | BasisOpportunity
export interface OpportunityStatus { running: boolean; computedAt: number | null; stale: boolean; coverage: Record<string, number>; lastError: string | null; targetNotional: number; notionals: number[]; feeSources: Partial<Record<VenueId, string>> }

export type AlertRuleType = 'MARKET_STRESS_EVENT_DETECTED' | 'SYMBOL_CROSSES_EMA200' | 'SYMBOL_RECOVERY_THRESHOLD' | 'WATCHLIST_CONDITION' | 'FUNDING_EXTREME' | 'OI_REGIME_CHANGE' | 'CROSS_EXCHANGE_OPPORTUNITY'
export interface AlertRule { id: string; type: AlertRuleType; enabled: boolean; symbol: string | null; venue: VenueId | null; parameters: Record<string, unknown>; createdAt: number; updatedAt: number }
export interface AlertEvent { id: string; ruleId: string | null; type: AlertRuleType; symbol: string | null; venue: VenueId | null; status: 'TRIGGERED' | 'ACKNOWLEDGED'; payload: Record<string, unknown>; createdAt: number; triggeredAt: number; acknowledgedAt: number | null }

export interface VenueStatus { venue: VenueId; health: { state: string; lastSuccessfulAt: number | null; latencyMs?: number | null; error?: string | null }; failureCount: number; instrumentsDiscovered: number; instrumentsTracked: number; restLastSuccessfulAt: number | null; streamLastMessageAt: number | null; reconnectAttempt: number }
export interface DataQualitySnapshot { computedAt: number; status: 'GOOD' | 'DEGRADED' | 'UNAVAILABLE'; semantics: { unavailableEncoding: 'NULL'; measuredZeroEncoding: '0'; confidenceMeaning: 'DATA_COMPLETENESS_ONLY' }; coverage: Record<string, number>; venues: { venue: VenueId; state: string; lastSuccessfulAt: number | null; failureCount: number; requestError: string | null; capabilities: Record<string, string> }[]; instruments: unknown[]; alignment: Record<string, number | null>; historicalCoverage: Record<string, unknown> }
export interface OperationsSnapshot { computedAt: number; process: { startedAt: number; uptimeMs: number; pid: number; nodeVersion: string; memoryBytes: Record<string, number>; shuttingDown: boolean; shutdownSignal: string | null }; snapshot: Record<string, unknown>; collection: unknown; venues: unknown[]; requests: unknown[]; opportunities: unknown; storageMaintenance: unknown; semantics: Record<string, boolean> }

export interface DepthSideLevel { price: number; quantity: number }
export interface VenueBook {
  instruments: { id: string; symbol: string; venue: VenueId; unit: string }[]
  selected: string | null
  depth: { knownAt: number; sequence: string | null; bids: DepthSideLevel[]; asks: DepthSideLevel[] } | null
  l2: { state: string; source: string; engine: string; applied: number; resets: number; error: string | null; staleAfterMs: number } | null
}

export interface L3Order extends DepthSideLevel { id: string; side: 'bid' | 'ask' }
export interface OrderSides { bids: L3Order[]; asks: L3Order[] }
export interface L3Snapshot {
  symbols: string[]
  sources?: { symbol: string; venue: string; market: string; state: string; expiresAt?: number; error: string | null }[]
  book: { symbol: string; venue: string; market?: string; source?: 'R0' | 'L4_NODE' | 'MBO_BRIDGE'; state: string; sequence: number | null; engine: string
    expiresAt: number; updatedAt: number | null; resets: number; checks: number; error: string | null
    orders: OrderSides | null } | null
}
export interface RecordingRange { id: string; first: number; last: number; firstId: number; lastId: number; unit: string }
export type BookLevel = 'L2' | 'L3'
export interface BookHistory { state: string; instruments: RecordingRange[]; maxMiB: number }
export interface RecordedOrders {
  id: number; at: number; kind: 'snapshot' | 'update' | 'gap'; sequence: number | null
  change: L3Order | null; orders: OrderSides | null
}
export type RecordedFrame = RecordedOrders | { id: number; at: number; depth: VenueBook['depth'] }
export interface ReplayCursor { at?: number; after?: number; before?: number; end: number }

export interface TerminalRepositoryMethods {
  getL3Book(symbol?: string): Promise<Snapshot<L3Snapshot>>
  getBookHistory(level: BookLevel): Promise<Snapshot<BookHistory>>
  getReplay(instrument: string, cursor: ReplayCursor, level?: BookLevel): Promise<Snapshot<{ instrument: string; frames: RecordedFrame[] }>>
  getVenueBook(instrument?: string): Promise<Snapshot<VenueBook>>
  getMarketStatus(): Promise<Snapshot<AlwaysOnMarketStatus>>
  getMarketBreadth(): Promise<Snapshot<MarketBreadthSnapshot>>
  getMarketSymbols(search?: string): Promise<Snapshot<{ rows: AlwaysOnSymbol[]; matched: number; offset: number; limit: number }>>
  getMarketSymbol(symbol: string): Promise<Snapshot<AlwaysOnSymbol>>
  getMarketStress(): Promise<Snapshot<MarketStressSnapshot>>
  getEventStructure(eventId: string): Promise<Snapshot<ArchivedStructure | null>>
  getMarketStructure(): Promise<Snapshot<StructureMarket>>
  getMarketStructureSymbol(symbol: string): Promise<Snapshot<StructureDetail>>
  getRelativeValue(): Promise<Snapshot<RelativeValueSnapshot>>
  getRelativeValueAsset(asset: string): Promise<Snapshot<RelativeValueSnapshot>>
  getOpportunityStatus(): Promise<Snapshot<OpportunityStatus>>
  getOpportunities(kind: OpportunityKind): Promise<Snapshot<Opportunity[]>>
  getAlertRules(): Promise<Snapshot<AlertRule[]>>
  createAlertRule(rule: Omit<AlertRule, 'id' | 'createdAt' | 'updatedAt'>): Promise<Snapshot<AlertRule>>
  updateAlertRule(id: string, patch: Partial<AlertRule>): Promise<Snapshot<AlertRule>>
  deleteAlertRule(id: string): Promise<void>
  getAlertEvents(status?: AlertEvent['status']): Promise<Snapshot<AlertEvent[]>>
  acknowledgeAlert(id: string): Promise<Snapshot<AlertEvent>>
  getVenueStatus(): Promise<Snapshot<VenueStatus[]>>
  getDataQuality(): Promise<Snapshot<DataQualitySnapshot>>
  getOperations(): Promise<Snapshot<OperationsSnapshot>>
  getEvent(id: string): Promise<Snapshot<MarketEvent>>
  /** Single-symbol writes; both answer with the complete stored list. */
  addToWatchlist(symbol: string): Promise<Snapshot<string[]>>
  removeFromWatchlist(symbol: string): Promise<Snapshot<string[]>>
}

export type TerminalSnapshot<T> = Snapshot<T> & { coverage?: UniverseCoverage | Record<string, unknown>; quality?: unknown }
