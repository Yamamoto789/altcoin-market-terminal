/**
 * State vocabulary → presentation.
 *
 * The four taxonomies (crash / recovery / EMA / regime) are DELIVERED by the
 * repository. Nothing here derives a state — these maps only decide how a
 * state that already exists is drawn. If you find yourself writing an `if`
 * over prices in this file, it belongs in the backend.
 */

import type {
  CrashSeverity,
  EmaState,
  MarketRegime,
  Quadrant,
  RecoveryState,
  Sector,
  WickSeverity,
} from '@contracts/types'

/* ── EMA state ─────────────────────────────────────────────────────── */

const EMA_CLASS: Record<EmaState, string> = {
  LEADER: 'b-leader',
  TREND_RECOVERED: 'b-trend',
  HOLDING_EMA200: 'b-reclaim',
  RECLAIM: 'b-reclaim',
  TESTING_EMA200: 'b-testing',
  EMA200_REJECTED: 'b-rejected',
  BOUNCE: 'b-bounce',
  BROKEN: 'b-broken',
}

/** Column-width-safe labels. The full token is in the tooltip. */
const EMA_SHORT: Record<EmaState, string> = {
  LEADER: 'LEADER',
  TREND_RECOVERED: 'TREND_REC',
  HOLDING_EMA200: 'HOLDING_200',
  RECLAIM: 'RECLAIM',
  TESTING_EMA200: 'TESTING_200',
  EMA200_REJECTED: 'EMA200_REJ',
  BOUNCE: 'BOUNCE',
  BROKEN: 'BROKEN',
}

const EMA_DEFINITION: Record<EmaState, string> = {
  LEADER: 'Trend recovered and trading above the pre-crash FOMO high.',
  TREND_RECOVERED: 'Price above EMA20, EMA20 above EMA200.',
  HOLDING_EMA200: 'Price remains above EMA200 but is below EMA20.',
  RECLAIM: 'Price back above EMA200 while EMA20 is still below it.',
  TESTING_EMA200: 'Price within 1% below EMA200.',
  EMA200_REJECTED: 'Crossed above EMA200, then closed back under and held under.',
  BOUNCE: 'Above EMA20 but still below EMA200.',
  BROKEN: 'Price below EMA20, EMA20 below EMA200.',
}

export const emaClass = (s: EmaState) => EMA_CLASS[s] ?? 'b-mild'
export const emaShort = (s: EmaState) => EMA_SHORT[s] ?? s
export const emaDefinition = (s: EmaState) => EMA_DEFINITION[s] ?? ''

/* ── crash severity ────────────────────────────────────────────────── */

const CRASH_CLASS: Record<CrashSeverity, string> = {
  MILD: 'b-mild',
  CRASH: 'b-crash',
  SEVERE: 'b-severe',
  EXTREME: 'b-extreme',
}
export const crashClass = (s: CrashSeverity) => CRASH_CLASS[s] ?? 'b-mild'
export const wickClass = (s: WickSeverity) => CRASH_CLASS[s] ?? 'b-mild'

/* ── recovery state ────────────────────────────────────────────────── */

const RECOVERY_CLASS: Record<RecoveryState, string> = {
  CAPITULATION: 'b-cap',
  WEAK: 'b-weak',
  RECOVERING: 'b-recovering',
  STRONG: 'b-strong',
  NEW_HIGH: 'b-newhigh',
}
const RECOVERY_LABEL: Record<RecoveryState, string> = {
  CAPITULATION: 'CAPITULATION',
  WEAK: 'WEAK',
  RECOVERING: 'RECOVERING',
  STRONG: 'STRONG',
  NEW_HIGH: 'NEW HIGH',
}
export const recoveryClass = (s: RecoveryState) => RECOVERY_CLASS[s] ?? 'b-mild'
export const recoveryLabel = (s: RecoveryState) => RECOVERY_LABEL[s] ?? s

/**
 * Recovery magnitude → colour ramp. Bands match the RecoveryState thresholds
 * so a coloured number and its badge can never disagree.
 */
export function recoveryColor(recoveryPct: number): string {
  if (recoveryPct >= 100) return '#5FE2B0'
  if (recoveryPct >= 80) return '#3EB88C'
  if (recoveryPct >= 50) return '#D2AB4E'
  if (recoveryPct >= 30) return '#DC8A55'
  return '#D2665F'
}

/* ── market regime ─────────────────────────────────────────────────── */

const REGIME_CLASS: Record<MarketRegime, string> = {
  FOMO: 'b-fomo',
  DELEVERAGING: 'b-delev',
  EARLY_RECOVERY: 'b-early',
  BROAD_RECOVERY: 'b-broad',
  ROTATION: 'b-rot',
  RISK_OFF: 'b-risk',
}
const REGIME_LABEL: Record<MarketRegime, string> = {
  FOMO: 'FOMO',
  DELEVERAGING: 'DELEVERAGING',
  EARLY_RECOVERY: 'EARLY RECOVERY',
  BROAD_RECOVERY: 'BROAD RECOVERY',
  ROTATION: 'ROTATION',
  RISK_OFF: 'RISK OFF',
}
/** [bar colour, foreground] for the regime track. */
const REGIME_INK: Record<MarketRegime, [string, string]> = {
  FOMO: ['#3B2E5C', '#9182BA'],
  DELEVERAGING: ['#5C2C29', '#B97772'],
  EARLY_RECOVERY: ['#5C3E22', '#A9845A'],
  BROAD_RECOVERY: ['#5A4A20', '#9C8A52'],
  ROTATION: ['#43C892', '#43C892'],
  RISK_OFF: ['#1A2027', '#7E8796'],
}
export const regimeClass = (r: MarketRegime) => REGIME_CLASS[r] ?? 'b-mild'
export const regimeLabel = (r: MarketRegime) => REGIME_LABEL[r] ?? r
export const regimeInk = (r: MarketRegime, active: boolean): [string, string] => {
  const [bar, fg] = REGIME_INK[r] ?? ['#1A2027', '#7E8796']
  return active ? [fg, fg] : [bar, fg]
}
/** Fixed display order of the regime path. */
export const REGIME_ORDER: MarketRegime[] = [
  'FOMO',
  'DELEVERAGING',
  'EARLY_RECOVERY',
  'BROAD_RECOVERY',
  'ROTATION',
  'RISK_OFF',
]

/* ── market structure ──────────────────────────────────────────────── */

export const STRUCTURE_BADGE = {
  RISK_REBUILD: 'ms-risk',
  SHORT_COVERING: 'ms-short',
  LEVERAGED_CHASE: 'ms-chase',
  FAILED_RECOVERY: 'ms-failed',
  NEUTRAL: 'ms-neutral',
  INCOMPLETE: 'ms-incomplete',
} as const

/* ── quadrants + sectors ───────────────────────────────────────────── */

const QUADRANT_META: Record<Quadrant, { label: string; color: string; blurb: string }> = {
  LEADER: {
    label: 'LEADER',
    color: '#43C892',
    blurb: 'Fast recovery and positive deleveraging alpha. Capital is being absorbed here.',
  },
  MARKET_BETA: {
    label: 'MARKET BETA',
    color: '#C99A3A',
    blurb: 'Recovered with the tape, no idiosyncratic edge. Pure beta exposure.',
  },
  EARLY_TURN: {
    label: 'EARLY TURN',
    color: '#5B93C4',
    blurb: 'Lagging the tape but outperforming its own peer group — rotation candidate.',
  },
  LAGGARD: {
    label: 'LAGGARD',
    color: '#DB6660',
    blurb: 'Slow recovery and negative alpha. Bid has left; no structural repair.',
  },
}
export const quadrantMeta = (q: Quadrant) => QUADRANT_META[q]
/** Reading order matches the plot: top-left, top-right, bottom-left, bottom-right. */
export const QUADRANT_GRID: Quadrant[] = ['EARLY_TURN', 'LEADER', 'LAGGARD', 'MARKET_BETA']

const SECTOR_COLOR: Record<Sector, string> = {
  L1: '#5B93C4',
  L2: '#7A6FA8',
  Meme: '#C99A3A',
  DeFi: '#3EB88C',
  AI: '#5FE2B0',
  Gaming: '#DC8A55',
  Other: '#8A94A2',
}
export const sectorColor = (s: Sector) => SECTOR_COLOR[s] ?? '#8A94A2'
export const SECTORS: (Sector | 'All')[] = [
  'All',
  'L1',
  'L2',
  'Meme',
  'DeFi',
  'AI',
  'Gaming',
  'Other',
]

/* ── directional ink ───────────────────────────────────────────────── */

/** `up` / `dn` / `fl` for a signed metric, with a dead-band around zero. */
export function tone(v: number | null, deadband = 0.05): 'up' | 'dn' | 'fl' {
  if (v === null) return 'fl'
  if (v > deadband) return 'up'
  if (v < -deadband) return 'dn'
  return 'fl'
}

export const INK = {
  hi: '#F1F4F8',
  base: '#CDD5DF',
  // dim / faint / off mirror --color-ink-2 / -3 / -off.
  dim: '#9AA3B1',
  faint: '#7E8796',
  off: '#7E8796',
  up: '#43C892',
  down: '#DB6660',
  amber: '#C99A3A',
  orange: '#CE7A45',
  blue: '#5B93C4',
  purple: '#9B7BE0',
  ema20: '#9B7BE0',
  ema200: '#E4EAF2',
  rule: '#181D24',
  rule2: '#232B35',
  grid: '#141920',
} as const

/** Volume-z ink: only a real expansion earns green. */
export const volumeTone = (z: number | null) => (z === null ? 'fl' : z >= 1.5 ? 'up' : z < 0 ? 'dn' : 'fl')

/** Taker-buy ink is centred on 0.50, not on zero. */
export function takerColor(ratio01: number | null): string {
  if (ratio01 === null) return INK.faint
  if (ratio01 >= 0.55) return INK.up
  if (ratio01 >= 0.5) return INK.base
  return INK.down
}

/** T80 ink: fast recoveries stand out, unreached ones recede. */
export function t80Color(h: number | null): string {
  if (h === null) return INK.off
  if (h < 15) return INK.up
  if (h < 25) return INK.base
  return INK.dim
}
