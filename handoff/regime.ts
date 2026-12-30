/** Price observations and instrument-level evidence have separate scopes and clocks. */
export type PriceSignal = 'INSUFFICIENT_DATA' | 'NEUTRAL' | 'BROAD_SELLOFF' | 'IDIOSYNCRATIC_CRASH'
  | 'RISK_ON' | 'RISK_OFF' | 'BROAD_RECOVERY' | 'ALT_ROTATION' | 'SECTOR_ROTATION' | 'COMPRESSION' | 'BREAKOUT' | 'FOMO'
export type EvidenceSignal = 'DELEVERAGING' | 'LONG_LIQUIDATION_CASCADE' | 'SHORT_SQUEEZE'
  | 'LEVERAGED_RALLY' | 'SPOT_LED_RALLY' | 'LIQUIDITY_SHOCK' | 'SHORT_COVERING' | 'RISK_REBUILD' | 'FAILED_RECOVERY'

export interface RegimeWindow {
  horizon: '15m' | '1h' | '4h' | '24h'
  eligible: number
  medianPct: number | null
  selloffPct: number | null
  baselineWindows: number | null
  advancingPct: number | null
  btcPct: number | null
  thresholdPct: number | null
  volumeRatio: number | null
  leadingSector: string | null
  signals: PriceSignal[]
}
export interface SupportingSignal {
  signal: EvidenceSignal
  symbol: string
  at: number
  windowMs: number
  metrics: Partial<Record<'pricePct' | 'oiPct' | 'fundingPct' | 'liquidationPct' | 'spotPct' | 'depthPct' | 'spreadRatio' | 'takerImbalance', number>>
}
export interface RegimeEvidence {
  evaluatedAt: number
  structureCount: number
  liquidationCount: number
  spotCount: number
  bookCount: number
  signals: SupportingSignal[]
}
export interface MarketRegimeV2 {
  version: 2
  asOf: number
  total: number
  windows: RegimeWindow[]
  evidence: RegimeEvidence | null
}
