/**
 * Altcoin Market Terminal — domain model.
 *
 * This file is the boundary between UI and data. Components import from here
 * and nothing else; no component may import an exchange SDK, a fetch wrapper,
 * or anything named `binance`. Swapping the mock repository for a live one
 * must not touch a single component.
 *
 * Units, fixed everywhere:
 *   - percentages are whole numbers  (-31.4 means -31.4%, not -0.314)
 *   - ratios are 0..1                (pathEfficiency 0.81)
 *   - z-scores are standard deviations
 *   - durations are hours            (t80Hours 9.5)
 *   - timestamps are epoch millis, UTC
 *   - prices are raw quote-asset numbers, never pre-formatted strings
 */

/* ────────────────────────────── enums ────────────────────────────── */

export type Sector = 'L1' | 'L2' | 'Meme' | 'DeFi' | 'AI' | 'Gaming' | 'Other'

export type Interval = '5m' | '15m' | '1h' | '4h' | '1d'

/** Universe-wide state. Exactly one is active per event. */
export type MarketRegime =
  | 'LOW_RECOVERY'
  | 'ADVANCED_RECOVERY'
  | 'FOMO'
  | 'DELEVERAGING'
  | 'EARLY_RECOVERY'
  | 'BROAD_RECOVERY'
  | 'ROTATION'
  | 'RISK_OFF'

/** Depth of the move from FOMO high to structural low. */
export type CrashSeverity = 'MILD' | 'CRASH' | 'SEVERE' | 'EXTREME'

/** How far the crash range has been retraced, as of now. */
export type RecoveryState =
  | 'CAPITULATION'
  | 'WEAK'
  | 'RECOVERING'
  | 'STRONG'
  | 'NEW_HIGH'

/**
 * Trend state against EMA20 / EMA200. Order matters, not just position —
 * RECLAIM and TREND_RECOVERED are both "above EMA200" but structurally different.
 */
export type EmaState =
  | 'BROKEN'            // price < EMA20 < EMA200
  | 'BOUNCE'            // price > EMA20, price < EMA200
  | 'TESTING_EMA200'    // price within 1% below EMA200
  | 'EMA200_REJECTED'   // crossed above EMA200, then closed back under and held under
  | 'RECLAIM'           // price > EMA200 while EMA20 < EMA200
  | 'HOLDING_EMA200'    // price > EMA200, EMA20 > EMA200, but price < EMA20
  | 'TREND_RECOVERED'   // price > EMA20 > EMA200
  | 'LEADER'            // TREND_RECOVERED and price > FOMO high

/** Separate from CrashSeverity: how much of the drop was liquidation wick. */
export type WickSeverity = 'MILD' | 'CRASH' | 'SEVERE' | 'EXTREME'

export type RiskClass = 'LOW' | 'MED' | 'HIGH'

export type Venue = 'BINANCE' | 'OKX' | 'BYBIT'

/* ────────────────────────── market event ────────────────────────── */

/**
 * The anchor for the entire model. Every recovery, alpha and rank figure is
 * relative to one event. With no active event those fields are undefined,
 * not zero — see the "no active event" state in the design.
 */
export interface MarketEvent {
  pressure?: { eligible: number; total: number; down10Pct: number; scope: 'BROAD' | 'CONCENTRATED' }
  id: string                          // 'EVT-2608-21A'
  status: 'ACTIVE' | 'CLOSED'
  closeReason?: 'HISTORY_LIMIT'
  regime: MarketRegime
  regimeSince: number                 // epoch ms
  startedAt: number                   // epoch ms — legacy alias of eventOnsetAt
  eventOnsetAt: number                // retrospective deterioration onset; not tradable
  eventDetectedAt: number             // first closed-bar information time when signal was knowable
  stressPeakAt: number                // epoch ms — worst cross-sectional stress inside episode
  closedAt: number | null
  interval: Interval                  // the interval the model runs on ('15m')
  universeSize: number                // symbols in scope, e.g. 284
  medianDrawdownPct: number           // -18.7
  medianRecoveryPct: number           // 61.4
  severeCrashCount: number            // symbols at SEVERE or EXTREME
  newHighCount: number                // symbols with recovery > 100%
  recoveryP25Pct: number
  recoveryP75Pct: number
  phases: EventPhase[]
}

export interface EventPhase {
  recoveryPct?: number
  sample?: number
  regime: MarketRegime
  startedAt: number
  endedAt: number | null              // null = current phase
  headline: string                    // 'ROTATION'
  detail: string                      // one sentence, shown in the phase log
}

/* ───────────────────────── metric groups ────────────────────────── */

/** Group 1 of 5. Never collapse these five groups into one score. */
export interface CrashMetrics {
  fomoHigh: number
  fomoHighAt: number                  // epoch ms
  wickLow: number                     // deepest print
  structuralLow: number               // confirmed close-based low — the anchor
  crashLowAt: number                  // epoch ms of the structural low
  drawdownPct: number                 // (structuralLow - fomoHigh) / fomoHigh * 100
  wickDrawdownPct: number             // same, using wickLow
  crashZ: number                      // cross-sectional z-score of drawdownPct
  severity: CrashSeverity
  wickSeverity: WickSeverity
  crashDurationHours: number
}

/** Group 2 of 5. */
export interface RecoveryMetrics {
  recoveryPct: number                 // (last - structuralLow) / (fomoHigh - structuralLow) * 100
  maxRecoveryPct: number              // best reached since the low — exposes give-back
  recoveryPercentile: number          // 0..100 within the event universe; ties share it, a lone symbol is 50
  recoveryRank: number                // 1 = best; ties share the best rank
  t25Hours: number | null             // hours from structural low to 25% recovery
  t50Hours: number | null
  t80Hours: number | null
  t100Hours: number | null            // null = never reached
  pathEfficiency: number              // 0..1, net displacement / total travelled
  state: RecoveryState
}

/** Group 3 of 5. */
export interface RelativeStrengthMetrics {
  vsBtcPct: number | null                    // outperformance since the structural low
  vsEthPct: number | null
  vsSectorPct: number | null
  deleveragingAlphaPct: number        // vs the universe median recovery path
  alphaZ: number                      // cross-sectional z-score
  /**
   * Trailing 1h close-to-close return minus the event cohort median, both read
   * at the same closed bar. null = the symbol lacks either close. Absent from
   * events archived before this field existed.
   */
  momentum1hVsEventPct?: number | null
  sectorRank: number
  sectorSize: number
}

/** Group 4 of 5. */
export interface TrendState {
  ema20: number
  ema200: number
  aboveEma20: boolean
  aboveEma200: boolean
  state: EmaState
  ema200TestedAt: number | null       // epoch ms
  ema200ReclaimedAt: number | null
  ema200RejectedAt: number | null
}

/** Group 5 of 5. */
export interface FlowMetrics {
  volumeZ: number | null                     // vs equal-length pre-event windows
  takerBuyRatio: number | null               // 0..1, cumulative since the structural low
  quoteVolume24h: number | null              // USD notional
  openInterestUsd: number | null      // null until the OI module ships
}

/* ─────────────────────────── the row ────────────────────────────── */

/**
 * One symbol inside one event. This is what the Rotation table renders and
 * what the split-view inspector reads — no extra fetch on row select.
 */
export interface RecoveryAsset {
  symbol: string                      // 'ACEUSDT'
  base: string                        // 'ACE'
  sector: Sector
  eventId: string

  lastPrice: number
  change24hPct: number | null
  quoteVolume24h: number | null

  /** Ordering only. Never rendered as a quality score. */
  rotationRank: number

  crash: CrashMetrics
  recovery: RecoveryMetrics
  relative: RelativeStrengthMetrics
  trend: TrendState
  flow: FlowMetrics

  updatedAt: number
}

/* ─────────────────────────── chart data ─────────────────────────── */

export interface Candle {
  t: number                           // open time, epoch ms
  o: number
  h: number
  l: number
  c: number
  v: number                           // base volume
  takerBuyBase: number
}

export type ChartMarkerKind =
  | 'FOMO_HIGH'
  | 'FLASH_CRASH'
  | 'WICK_LOW'
  | 'STRUCTURAL_LOW'
  | 'T25' | 'T50' | 'T80' | 'T100'
  | 'EMA200_TEST'
  | 'EMA200_RECLAIM'
  | 'EMA200_REJECTED'
  | 'FAILED_BOUNCE'
  | 'NEW_HIGH'

export interface ChartMarker {
  kind: ChartMarkerKind
  t: number                           // epoch ms — must land on a candle open time
  price: number
  label: string                       // display text, already localised
}

/** Horizontal reference lines. `pct` is null for structure lines. */
export interface RecoveryLevel {
  pct: 25 | 50 | 80 | 100 | null
  kind: 'RECOVERY' | 'FOMO_HIGH' | 'STRUCTURAL_LOW' | 'WICK_LOW'
  price: number
  reached: boolean
}

export interface SymbolSeries {
  symbol: string
  interval: Interval
  candles: Candle[]                   // ascending by t, no gaps
  ema20: (number | null)[]            // index-aligned with candles
  ema200: (number | null)[]           // null during warm-up
  levels: RecoveryLevel[]
  markers: ChartMarker[]
}

/** All four curves normalised to 100 at the symbol's structural low. */
export interface RelativeStrengthSeries {
  t: number[]                         // epoch ms, shared x-axis
  symbol: number[]
  btc: (number | null)[]
  eth: (number | null)[]
  sectorMedian: (number | null)[]
}

export interface RecoveryPathPoint {
  hoursSinceLow: number
  recoveryPct: number
}

export interface SymbolDetail {
  asset: RecoveryAsset
  series: SymbolSeries
  relativeStrength: RelativeStrengthSeries
  recoveryPath: RecoveryPathPoint[]
}

/* ───────────────────── market-level aggregates ──────────────────── */

export interface BreadthMetric {
  key:
    | 'ABOVE_EMA200'
    | 'ABOVE_EMA20'
    | 'RECOVERY_GT_50'
    | 'RECOVERY_GT_80'
    | 'NEW_HIGH'
    | 'BELOW_CRASH_MIDPOINT'
  label: string
  pct: number                         // 0..100
  count: number
  universeSize: number
  delta1hPp: number | null                   // percentage points vs 1h ago
  /** true when a falling value is the healthy direction (BELOW_CRASH_MIDPOINT) */
  inverted: boolean
}

export interface MarketBreadth {
  eventId: string
  metrics: BreadthMetric[]
  timeline: BreadthTimelinePoint[]    // 48h, one point per interval bar
}

export interface BreadthTimelinePoint {
  t: number
  eligible?: number
  aboveEma20Pct: number | null
  aboveEma200Pct: number | null
  recoveryGt50Pct: number | null
  regime: MarketRegime | null
}

/** Holds lower <= value < upper. */
export interface DistributionBucket {
  key: string                         // '50-80%', '≥100%'
  lower: number | null                // null = open-ended
  upper: number | null                // null = open-ended
  count: number
  pct: number
  /** Present on the crash distribution only. */
  severity?: CrashSeverity
}

/** Recovery values keep their sign. Crash values are drawdown depths, so 18.7 means −18.7%. */
export interface Distribution {
  buckets: DistributionBucket[]
  median: number
  p25: number
  p75: number
}

export interface SectorAggregate {
  sector: Sector
  count: number
  medianRecoveryPct: number | null
  aboveEma200Pct: number | null
  medianAlphaPct: number | null
  leaderCount: number
  trend: null | 'ROTATING_IN' | 'IN_LINE' | 'LAGGING' | 'ROTATING_OUT'
}

export interface OverviewSnapshot {
  event: MarketEvent
  breadth: MarketBreadth
  recoveryDistribution: Distribution
  crashDistribution: Distribution
  sectors: SectorAggregate[]
  topAlpha: RecoveryAsset[]           // 6
  bottomAlpha: RecoveryAsset[]        // 6
}

/* ─────────────────────────── market map ─────────────────────────── */

/**
 * The side of each event median a point sits on. A description of two
 * readings, not a forecast or a trade signal.
 */
export type Quadrant =
  | 'HIGH_RECOVERY_1H_ABOVE'
  | 'HIGH_RECOVERY_1H_BELOW'
  | 'LOW_RECOVERY_1H_ABOVE'
  | 'LOW_RECOVERY_1H_BELOW'
  | 'NEUTRAL'                         // on either median: ties, or a one-symbol event
  | 'UNAVAILABLE'                     // y is null, so the point cannot be plotted

export interface MarketMapPoint {
  symbol: string
  base: string
  sector: Sector
  x: number                           // recoveryPercentile, 0..100
  y: number | null                    // momentum1hVsEventPct; never derived from x
  size: number | null                 // quoteVolume24h
  emaState: EmaState
  recoveryPct: number
  quadrant: Quadrant
}

export interface QuadrantAggregate {
  quadrant: Quadrant
  count: number
  medianRecoveryPct: number | null    // null when count is 0
  medianMomentumPct: number | null    // null when count is 0 or UNAVAILABLE
}

/* ────────────────────── arbitrage (Q4, reserved) ────────────────── */

/**
 * Deliberately NOT part of RecoveryAsset and never an input to rotationRank.
 * Dislocation alpha is priced from venue microstructure, not from the event.
 */
export type ArbitrageKind = 'CROSS_EXCHANGE' | 'FUNDING' | 'BASIS'

export interface ArbitrageOpportunityBase {
  kind: ArbitrageKind
  symbol: string
  liquidityUsd: number
  riskClass: RiskClass
  updatedAt: number
}

export interface CrossExchangeOpportunity extends ArbitrageOpportunityBase {
  kind: 'CROSS_EXCHANGE'
  venuePrices: Partial<Record<Venue, number>>
  venueTimestamps: Partial<Record<Venue, number>>  // reject stale legs
  spreadPct: number
  spreadZ: number
  grossEdgePct: number
  takerFeePct: number                 // both legs, at the account fee tier
  expectedSlippagePct: number         // modelled from book depth at target size
  netEdgePct: number                  // the only sortable edge column
  convergenceProb: number             // 0..1
}

export interface FundingOpportunity extends ArbitrageOpportunityBase {
  kind: 'FUNDING'
  fundingByVenue: Partial<Record<Venue, number>>
  intervalHoursByVenue: Partial<Record<Venue, number>>  // never assume 8
  nextFundingAtByVenue: Partial<Record<Venue, number>>
  fundingEdgePct: number
  fundingEdgeZ: number
  carry8hPct: number
  annualisedPct: number
  openInterestSkew: number            // -1..1
}

export interface BasisOpportunity extends ArbitrageOpportunityBase {
  kind: 'BASIS'
  spotPrice: number
  perpPrice: number
  basisPct: number
  basisZ: number
  quarterlyPrice: number | null
  quarterlyBasisPct: number | null
  annualisedPct: number | null
  daysToExpiry: number | null
}

export type ArbitrageOpportunity =
  | CrossExchangeOpportunity
  | FundingOpportunity
  | BasisOpportunity

/* ───────────────────────── query + state ────────────────────────── */

export type SortKey =
  | 'rotationRank' | 'symbol' | 'lastPrice' | 'change24hPct'
  | 'drawdownPct' | 'recoveryPct' | 'recoveryPercentile' | 't80Hours'
  | 'deleveragingAlphaPct' | 'alphaZ' | 'vsSectorPct' | 'volumeZ' | 'takerBuyRatio'

export type QuickFilter =
  | 'LEADERS' | 'STRONG_RECOVERY' | 'EMA200_RECLAIM' | 'EMA200_REJECTED'
  | 'NEW_HIGH' | 'EXTREME_CRASH' | 'HIGH_ALPHA' | 'LOSING_BID'

export interface RotationQuery {
  eventId: string
  sector?: Sector | 'All'
  quickFilter?: QuickFilter
  search?: string
  minLiquidityUsd?: number
  crashSeverity?: CrashSeverity[]
  recoveryState?: RecoveryState[]
  emaState?: EmaState[]
  minVolumeZ?: number
  sortKey?: SortKey
  sortDir?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export interface RotationPage {
  rows: RecoveryAsset[]
  matched: number
  universeSize: number
  /** Aggregates over the FILTERED set — the footer strip renders these. */
  summary: {
    medianRecoveryPct: number | null
    medianAlphaPct: number | null
    aboveEma200Count: number
    newHighCount: number
  }
}

/**
 * Per-symbol failures never fail the page. The UI renders excluded symbols
 * as '—' rows with the reason, and ranks percentiles against `computed` only.
 */
export interface UniverseCoverage {
  requested: number
  computed: number
  excluded: { reason: string; count: number; symbols: string[] }[]
}

export type FeedStatus =
  | { state: 'CONNECTED'; latencyMs: number; lastMessageAt: number }
  | { state: 'STALE'; lastMessageAt: number; ageMs: number }
  | { state: 'DISCONNECTED'; lastMessageAt: number; code: number; retryIn: number; attempt: number; maxAttempts: number }

/** Every repository read resolves to this. `stale` drives the STALE ribbon. */
export interface Snapshot<T> {
  data: T
  computedAt: number
  stale: boolean
  coverage?: UniverseCoverage
}

/* ───────────────────── application data state ───────────────────── */

export type AppDataState =
  | 'INITIALIZING'
  | 'NO_ACTIVE_EVENT'
  | 'ACTIVE_EVENT'
  | 'ERROR'

export interface HealthStatus {
  pendingEventId?: string | null
  ok: boolean
  ready: boolean
  modelReady: boolean
  building: boolean
  lastError: string | null
  computedAt: number | null
  universe: {
    discovered: number
    loaded: number
    failed: number
    requests: number
  }
  noEventCandidate: {
    at: number
    medianDrawdownPct: number
  } | null
}

/* ─────────────────────────── repository ─────────────────────────── */

/**
 * The only surface a component may touch. `MockRepository` implements it today;
 * `BinanceRepository` implements it later. No other difference.
 */
export interface RotationRepository {
  getHealth(): Promise<HealthStatus>
  getActiveEvent(): Promise<Snapshot<MarketEvent | null>>
  listEvents(limit?: number): Promise<Snapshot<MarketEvent[]>>

  getOverview(eventId: string): Promise<Snapshot<OverviewSnapshot>>
  queryRotation(query: RotationQuery): Promise<Snapshot<RotationPage>>
  getSymbolDetail(eventId: string, symbol: string): Promise<Snapshot<SymbolDetail>>
  getMarketMap(eventId: string, sector?: Sector | 'All', minLiquidityUsd?: number): Promise<Snapshot<{
    points: MarketMapPoint[]
    quadrants: QuadrantAggregate[]
  }>>

  getWatchlist(): Promise<Snapshot<string[]>>
  setWatchlist(symbols: string[]): Promise<void>

  /** Q4. Throws NOT_IMPLEMENTED today; the UI renders the reserved layout. */
  queryArbitrage(kind: ArbitrageKind, eventId?: string): Promise<Snapshot<ArbitrageOpportunity[]>>

  subscribeFeedStatus(cb: (s: FeedStatus) => void): () => void
  /** Push updates for rows already on screen. Never re-sorts under the user. */
  subscribeRotation(eventId: string, cb: (rows: RecoveryAsset[]) => void): () => void
}
