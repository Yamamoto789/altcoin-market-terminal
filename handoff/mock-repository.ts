/**
 * Mock implementation of `RotationRepository`.
 *
 * Everything here is deterministic — same input, same output, no Date.now() in
 * the derivations — so screenshots and tests are stable. The event clock is
 * pinned to the design: started 2026-08-21 18:00 UTC, "now" 2026-08-22 19:32 UTC.
 *
 * Replace this file with `BinanceRepository` implementing the same interface.
 * Nothing else in the app should need to change.
 */

import type {
  ArbitrageKind, ArbitrageOpportunity, BreadthMetric, Candle, CrashSeverity,
  BreadthTimelinePoint, Distribution, EmaState, FeedStatus, HealthStatus, MarketEvent, MarketMapPoint, OverviewSnapshot,
  Quadrant, QuadrantAggregate, RecoveryAsset, RecoveryLevel, RecoveryState,
  MarketRegime, RotationPage, RotationQuery, RotationRepository, Sector, Snapshot, SymbolDetail,
  SymbolSeries, WickSeverity,
} from './types'

/* ─────────────────────────── clock ─────────────────────────── */

const NOW = Date.UTC(2026, 7, 22, 19, 32, 4)
const EVENT_START = Date.UTC(2026, 7, 21, 18, 0, 0)
const BAR_MS = 15 * 60 * 1000
const VISIBLE_BARS = 150
const WARMUP_BARS = 190
/** Open time of visible bar 0. */
const SERIES_START = Date.UTC(2026, 7, 21, 6, 15, 0)

/** Narrative bar indices, shared by every generated series. */
const BAR_FOMO_HIGH = 46
const BAR_WICK = 52
const BAR_STRUCTURAL_LOW = 54

/* ───────────────────────── seed data ───────────────────────── */

type Seed = [
  base: string, sector: Sector, price: number, change24h: number,
  drawdown: number, recovery: number, maxRecovery: number, percentile: number,
  t80: number | null, alpha: number, alphaZ: number, sectorRs: number,
  volumeZ: number, takerBuy: number, ema: EmaState, crash: CrashSeverity,
  recState: RecoveryState, quoteVolM: number, rank: number,
]

const SEEDS: Seed[] = [
  ['ACE',    'AI',     0.30119,    14.2, -31.4, 103, 103, 98.4,  9.5,  17.4,  2.7,  11.2,  2.4, 61, 'LEADER',          'SEVERE',  'NEW_HIGH',     184,   1],
  ['TAO',    'AI',     342.7,       8.9, -28.9, 101, 101, 97.1, 11.8,  13.9,  2.3,   8.4,  2.0, 60, 'LEADER',          'CRASH',   'NEW_HIGH',     410,   2],
  ['PENDLE', 'DeFi',   4.612,       7.4, -25.1,  99,  99, 95.8, 12.6,  10.7,  2.0,  12.1,  1.8, 59, 'LEADER',          'CRASH',   'NEW_HIGH',      98,   3],
  ['SUI',    'L1',     3.412,       6.8, -24.6,  96,  96, 94.2, 14.2,   9.8,  1.9,   6.1,  1.7, 58, 'TREND_RECOVERED', 'CRASH',   'STRONG',       940,   5],
  ['BONK',   'Meme',   0.00002184,  5.8, -32.4,  91,  91, 88.1, 16.4,   7.6,  1.5,   9.8,  1.6, 58, 'TREND_RECOVERED', 'SEVERE',  'STRONG',       342,   8],
  ['INJ',    'DeFi',   21.44,       5.2, -26.3,  88,  88, 84.6, 17.1,   6.9,  1.4,   7.7,  1.5, 57, 'TREND_RECOVERED', 'CRASH',   'STRONG',       224,  11],
  ['JUP',    'DeFi',   0.9124,      1.1, -19.8,  84,  84, 79.2, 15.9,   5.2,  1.1,   6.4,  1.0, 56, 'TREND_RECOVERED', 'MILD',    'STRONG',       132,  16],
  ['FET',    'AI',     1.372,       3.9, -30.2,  79,  81, 74.8, 19.8,   4.1,  0.9,  -1.4,  1.1, 56, 'RECLAIM',         'SEVERE',  'RECOVERING',   316,  22],
  ['RENDER', 'AI',     6.284,       2.7, -27.8,  74,  80, 69.4, 23.3,   2.6,  0.5,  -2.8,  0.7, 54, 'RECLAIM',         'CRASH',   'RECOVERING',   178,  29],
  ['WIF',    'Meme',   1.842,       4.6, -34.1,  72,  80, 66.9, 21.6,   3.4,  0.7,   5.8,  1.2, 55, 'RECLAIM',         'SEVERE',  'RECOVERING',   512,  34],
  ['LDO',    'DeFi',   1.482,       2.2, -22.9,  71,  71, 64.7, null,   1.4,  0.3,   2.8,  0.6, 52, 'RECLAIM',         'CRASH',   'RECOVERING',   118,  41],
  ['ARB',    'L2',     0.4127,      2.1, -22.4,  68,  68, 61.3, null,   1.2,  0.3,  -0.8,  0.4, 52, 'RECLAIM',         'CRASH',   'RECOVERING',   288,  48],
  ['ORDI',   'Other',  32.18,       3.1, -28.4,  66,  69, 58.8, null,   1.8,  0.4,   3.4,  0.9, 53, 'BOUNCE',          'CRASH',   'RECOVERING',   156,  57],
  ['PEPE',   'Meme',   0.00000982,  1.8, -29.7,  63,  66, 54.2, null,   0.4,  0.1,   2.2,  0.8, 53, 'BOUNCE',          'CRASH',   'RECOVERING',   688,  68],
  ['OP',     'L2',     1.284,       1.4, -23.8,  59,  64, 48.7, null,  -1.9, -0.4,  -3.1,  0.1, 49, 'TESTING_EMA200',  'CRASH',   'RECOVERING',   196,  94],
  ['APT',    'L1',     8.914,       0.6, -21.2,  57,  61, 45.1, null,  -2.4, -0.5,  -1.9,  0.2, 50, 'TESTING_EMA200',  'CRASH',   'RECOVERING',   204, 108],
  ['IMX',    'Gaming', 1.184,       0.4, -24.4,  52,  58, 38.6, null,  -3.8, -0.8,   1.1,  0.0, 48, 'EMA200_REJECTED', 'CRASH',   'RECOVERING',    74, 141],
  ['AXS',    'Gaming', 5.284,      -0.9, -26.8,  47,  55, 30.4, null,  -5.1, -0.9,  -0.6, -0.2, 46, 'EMA200_REJECTED', 'CRASH',   'WEAK',          62, 168],
  ['NEIRO',  'Meme',   0.001284,   -3.1, -38.2,  44,  55, 22.1, null,  -6.8, -1.1,  -9.4,  0.6, 46, 'EMA200_REJECTED', 'SEVERE',  'WEAK',         232, 197],
  ['SEI',    'L1',     0.4482,     -1.2, -33.6,  41,  49, 19.8, null,  -8.2, -1.4,  -6.9, -0.3, 44, 'BROKEN',          'SEVERE',  'WEAK',         142, 214],
  ['GALA',   'Gaming', 0.02418,    -1.8, -31.2,  36,  44, 14.2, null,  -9.6, -1.7,  -4.2, -0.4, 43, 'BROKEN',          'SEVERE',  'WEAK',          88, 236],
  ['TIA',    'L1',     5.128,      -2.4, -35.4,  28,  38,  9.6, null, -12.4, -2.1, -11.8, -0.6, 41, 'BROKEN',          'SEVERE',  'CAPITULATION', 268, 258],
  ['STRK',   'L2',     0.3128,     -2.8, -52.6,  24,  33,  6.4, null, -14.1, -2.4, -13.2, -0.8, 39, 'BROKEN',          'EXTREME', 'CAPITULATION',  96, 271],
  ['ZK',     'L2',     0.1284,     -3.4, -58.4,  18,  27,  3.2, null, -16.8, -2.8, -15.4, -1.1, 38, 'BROKEN',          'EXTREME', 'CAPITULATION',  84, 281],

  // ── wider cross-section ───────────────────────────────────────────
  // Below the Rotation liquidity floor in places, but the Market Map runs a
  // lower floor and needs the EARLY_TURN / MARKET_BETA corners populated.
  ['VIRTUAL','AI',     2.418,       6.4, -30.6,  93,  93, 90.1, 12.2,   8.2,  1.6,   7.4,  1.9, 59, 'LEADER',          'SEVERE',  'STRONG',       176,  26],
  ['AAVE',   'DeFi',   218.4,       4.2, -18.9,  89,  89, 86.2, 15.2,   5.4,  1.1,   6.1,  1.3, 57, 'TREND_RECOVERED', 'MILD',    'STRONG',       268,  40],
  ['TRUMP',  'Meme',   12.84,       3.8, -28.6,  86,  86, 82.4, 14.8,   4.6,  0.9,   2.2,  1.4, 57, 'TREND_RECOVERED', 'CRASH',   'STRONG',       448,  51],
  ['LINK',   'Other',  17.42,       0.8, -21.4,  82,  82, 77.4, 18.4,  -0.9, -0.2,   1.2,  0.3, 51, 'TREND_RECOVERED', 'CRASH',   'STRONG',       420,  65],
  ['LTC',    'Other',  92.4,       -0.3, -16.2,  79,  81, 74.6, 20.6,  -1.8, -0.3,  -0.8,  0.0, 49, 'BOUNCE',          'MILD',    'RECOVERING',   296,  73],
  ['UNI',    'DeFi',   8.124,       1.2, -20.6,  76,  76, 71.8, null,   0.8,  0.2,   1.4,  0.3, 52, 'RECLAIM',         'CRASH',   'RECOVERING',   214,  81],
  ['DOGE',   'Meme',   0.1284,      0.4, -23.6,  74,  77, 69.2, null,  -0.6, -0.1,  -3.4,  0.5, 50, 'BOUNCE',          'CRASH',   'RECOVERING',   780,  88],
  ['AVAX',   'L1',     24.16,      -0.2, -25.8,  69,  73, 63.4, null,  -1.4, -0.2,  -0.6,  0.2, 49, 'BOUNCE',          'CRASH',   'RECOVERING',   310, 105],
  ['NEAR',   'L1',     3.842,       0.3, -22.1,  65,  69, 58.1, null,  -0.3, -0.1,   0.4,  0.1, 50, 'BOUNCE',          'CRASH',   'RECOVERING',   240, 120],
  ['DOT',    'L1',     4.128,      -0.4, -24.9,  62,  67, 55.2, null,  -1.1, -0.2,  -0.9, -0.1, 48, 'TESTING_EMA200',  'CRASH',   'RECOVERING',   190, 128],
  ['GRT',    'AI',     0.1042,      0.6, -25.4,  60,  64, 51.4, null,   0.4,  0.1,  -2.1,  0.2, 51, 'BOUNCE',          'CRASH',   'RECOVERING',    68, 139],
  ['ATOM',   'L1',     4.284,      -1.1, -26.4,  57,  64, 47.6, null,  -2.2, -0.4,  -1.6, -0.2, 47, 'EMA200_REJECTED', 'CRASH',   'RECOVERING',   128, 149],
  ['BLUR',   'Other',  0.1842,      3.1, -27.2,  55,  57, 44.1, null,   3.4,  0.7,   4.1,  1.1, 56, 'RECLAIM',         'CRASH',   'RECOVERING',    58, 159],
  ['ETHFI',  'DeFi',   1.284,       2.6, -29.4,  54,  56, 42.4, null,   2.8,  0.6,   3.6,  0.8, 55, 'RECLAIM',         'CRASH',   'RECOVERING',    86, 164],
  ['FIL',    'Other',  3.128,      -1.6, -30.8,  52,  60, 40.2, null,  -3.1, -0.5,  -2.4, -0.3, 45, 'EMA200_REJECTED', 'SEVERE',  'RECOVERING',   104, 170],
  ['ENA',    'DeFi',   0.4218,      2.1, -31.8,  50,  52, 36.8, null,   1.9,  0.4,   2.4,  0.9, 54, 'RECLAIM',         'SEVERE',  'RECOVERING',   164, 180],
  ['APE',    'Gaming', 0.6284,      1.8, -32.6,  48,  50, 33.6, null,   1.6,  0.3,   2.6,  0.5, 53, 'RECLAIM',         'SEVERE',  'WEAK',          72, 189],
  ['MANTA',  'L2',     0.2864,      1.4, -33.4,  46,  50, 31.2, null,   1.2,  0.3,   2.8,  0.4, 52, 'BOUNCE',          'SEVERE',  'WEAK',          42, 196],
  ['SAND',   'Gaming', 0.2184,     -2.1, -36.2,  44,  52, 26.8, null,  -4.6, -0.8,  -2.8, -0.5, 44, 'BROKEN',          'SEVERE',  'WEAK',          54, 209],
  ['MANA',   'Gaming', 0.2846,     -2.4, -34.8,  40,  48, 21.4, null,  -5.2, -0.9,  -3.4, -0.6, 43, 'BROKEN',          'SEVERE',  'WEAK',          46, 224],
]

/** Universe totals the visible 24 are a liquidity-filtered slice of. */
const UNIVERSE = 284
const SECTOR_SIZES: Record<Sector, number> = {
  L1: 48, L2: 26, Meme: 41, DeFi: 52, AI: 34, Gaming: 29, Other: 54,
}

/* ───────────────────────── derivations ─────────────────────── */

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Wick reaches 1.284× the structural drawdown. Tune per symbol when live. */
const WICK_FACTOR = 1.284
/** Universe median drawdown at the crash Z reference point. */
const MEDIAN_DRAWDOWN = -18.7
const MEDIAN_DRAWDOWN_Z = -2.26

/**
 * Hours from the structural low to a recovery level.
 *
 * `null` means the level was never reached — decided by MAX recovery, not by
 * the current reading, so a symbol that touched 55% and gave it back still
 * reports its T25 and T50. When 80% was never reached there is no T80 to
 * scale from, so a slow-profile pace stands in.
 */
const MILESTONE_RATIO: Record<number, number> = { 25: 0.084, 50: 0.295, 80: 1, 100: 1.916 }
/** Hours from the structural low to the series peak — see BAR_PEAK. */
const PEAK_HOURS = 10.5

function milestoneHours(level: number, t80: number | null, maxRecoveryPct: number): number | null {
  if (maxRecoveryPct < level) return null
  const hours =
    t80 !== null
      ? t80 * MILESTONE_RATIO[level]
      : // No T80 to scale from: the max was reached at the peak, so every
        // lower level was crossed before it, never after.
        PEAK_HOURS * Math.pow(level / maxRecoveryPct, 1.6)
  return Number(hours.toFixed(1))
}

function wickSeverityOf(wickDrawdownPct: number): WickSeverity {
  const d = Math.abs(wickDrawdownPct)
  return d >= 40 ? 'EXTREME' : d >= 30 ? 'SEVERE' : d >= 22 ? 'CRASH' : 'MILD'
}

function buildAsset(s: Seed): RecoveryAsset {
  const [
    base, sector, price, change24h, dd, rec, maxRec, pct, t80,
    alpha, alphaZ, sectorRs, volumeZ, takerBuy, ema, crash, recState, volM, rank,
  ] = s

  // Invert recovery + drawdown back to the two anchor prices.
  const fomoHigh = price / (1 + dd / 100 - (dd / 100) * (rec / 100))
  const structuralLow = fomoHigh * (1 + dd / 100)
  const wickDrawdownPct = dd * WICK_FACTOR
  const wickLow = fomoHigh * (1 + wickDrawdownPct / 100)

  // A T80 is only meaningful if 80% was actually reached at some point.
  const t80Hours = t80 !== null && maxRec >= 80 ? t80 : null
  const t25 = milestoneHours(25, t80Hours, maxRec)
  const t50 = milestoneHours(50, t80Hours, maxRec)
  const t100 = milestoneHours(100, t80Hours, maxRec)

  const crashLowAt = SERIES_START + BAR_STRUCTURAL_LOW * BAR_MS
  const fomoHighAt = SERIES_START + BAR_FOMO_HIGH * BAR_MS

  const aboveEma200 = ema === 'LEADER' || ema === 'TREND_RECOVERED' || ema === 'HOLDING_EMA200' || ema === 'RECLAIM'
  const aboveEma20 = ema !== 'BROKEN'
  const range = fomoHigh - structuralLow

  return {
    symbol: base + 'USDT',
    base,
    sector,
    eventId: 'EVT-2608-21A',
    lastPrice: price,
    change24hPct: change24h,
    quoteVolume24h: volM * 1e6,
    rotationRank: rank,

    crash: {
      fomoHigh, fomoHighAt, wickLow, structuralLow, crashLowAt,
      drawdownPct: dd,
      wickDrawdownPct,
      crashZ: (dd / MEDIAN_DRAWDOWN) * MEDIAN_DRAWDOWN_Z,
      severity: crash,
      wickSeverity: wickSeverityOf(wickDrawdownPct),
      crashDurationHours: (BAR_STRUCTURAL_LOW - BAR_FOMO_HIGH) * 0.25,
    },
    recovery: {
      recoveryPct: rec,
      maxRecoveryPct: maxRec,
      recoveryPercentile: pct,
      recoveryRank: Math.max(1, Math.round((1 - pct / 100) * UNIVERSE) + 1),
      t25Hours: t25, t50Hours: t50, t80Hours: t80Hours, t100Hours: t100,
      pathEfficiency: clamp(0.42 + (rec / 100) * 0.38, 0.18, 0.95),
      state: recState,
    },
    relative: {
      vsBtcPct: alpha * 1.046,
      vsEthPct: alpha * 0.787,
      vsSectorPct: sectorRs,
      deleveragingAlphaPct: alpha,
      alphaZ,
      sectorRank: Math.max(1, Math.round((rank * SECTOR_SIZES[sector]) / UNIVERSE)),
      sectorSize: SECTOR_SIZES[sector],
    },
    trend: {
      // EMA20 sits just under price on a live bounce; EMA200 straddles the range.
      ema20: price * (aboveEma20 ? 0.988 : 1.014),
      ema200: structuralLow + range * (aboveEma200 ? 0.42 : 0.78),
      aboveEma20, aboveEma200,
      state: ema,
      ema200TestedAt: ema === 'BROKEN' ? null : crashLowAt + 9 * 3600_000,
      ema200ReclaimedAt: aboveEma200 ? crashLowAt + 1.5 * 3600_000 : null,
      ema200RejectedAt: ema === 'EMA200_REJECTED' ? crashLowAt + 10.5 * 3600_000 : null,
    },
    flow: {
      volumeZ,
      takerBuyRatio: takerBuy / 100,
      quoteVolume24h: volM * 1e6,
      openInterestUsd: null,
    },
    updatedAt: NOW,
  }
}

const ASSETS: RecoveryAsset[] = SEEDS.map(buildAsset)
const BY_SYMBOL = new Map(ASSETS.map(a => [a.symbol, a]))

/* ─────────────────── deterministic series ─────────────────── */

function lcg(seed: number) {
  let s = seed
  return () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
}

/**
 * Builds a plausible 15m OHLC series that HITS the asset's stated anchors:
 * the FOMO high, the wick low, the structural low, each reached recovery
 * milestone at its stated hour, the max-recovery peak, and the last price.
 */
function buildSeries(a: RecoveryAsset): SymbolSeries {
  if (a.flow.takerBuyRatio === null) throw new Error('Demo candles require a taker buy ratio')
  const { fomoHigh: fh, structuralLow: sl, wickLow } = a.crash
  const range = fh - sl
  const lvl = (p: number) => sl + (range * p) / 100
  const barOf = (hours: number) => BAR_STRUCTURAL_LOW + Math.round(hours * 4)

  const anchors: [number, number][] = [
    [0, fh * 0.777], [12, fh * 0.817], [24, fh * 0.866], [34, fh * 0.925], [40, fh * 0.965],
    [BAR_FOMO_HIGH, fh],
    [49, sl + range * 0.58],
    [51, sl * 1.065],
    [BAR_WICK, wickLow * 1.028],
    [53, sl * 0.972],
    [BAR_STRUCTURAL_LOW, sl],
  ]

  const { t25Hours, t50Hours, t80Hours, t100Hours, maxRecoveryPct, recoveryPct } = a.recovery
  const reached: [number | null, number][] = [
    [t25Hours, 25], [t50Hours, 50], [t80Hours, 80], [t100Hours, 100],
  ]
  for (const [h, pct] of reached) if (h !== null) anchors.push([barOf(h), lvl(pct)])

  // Peak, then give-back where max > current.
  const peakBar = maxRecoveryPct > recoveryPct ? 96 : VISIBLE_BARS - 8
  const lastAnchorBar = anchors[anchors.length - 1][0]
  if (peakBar > lastAnchorBar) anchors.push([peakBar, lvl(maxRecoveryPct)])
  if (maxRecoveryPct > recoveryPct) {
    anchors.push([Math.min(VISIBLE_BARS - 20, peakBar + 22), lvl(recoveryPct * 0.94)])
  }
  anchors.push([VISIBLE_BARS - 1, a.lastPrice])
  anchors.sort((x, y) => x[0] - y[0])

  const rnd = lcg(a.base.length * 977 + a.base.charCodeAt(0) * 13 + 7)
  const N = WARMUP_BARS + VISIBLE_BARS
  const close: number[] = []
  for (let i = 0; i < N; i++) {
    const b = i - WARMUP_BARS
    let v: number
    if (b < 0) {
      const f = (i + 1) / WARMUP_BARS
      const warmBase = fh * 0.654
      v = warmBase + (anchors[0][1] - warmBase) * (f * f * (3 - 2 * f))
    } else {
      v = anchors[anchors.length - 1][1]
      for (let k = 0; k < anchors.length - 1; k++) {
        if (b >= anchors[k][0] && b <= anchors[k + 1][0]) {
          const f = (b - anchors[k][0]) / (anchors[k + 1][0] - anchors[k][0] || 1)
          v = anchors[k][1] + (anchors[k + 1][1] - anchors[k][1]) * f
          break
        }
      }
    }
    close.push(v * (1 + (rnd() - 0.5) * 0.0042))
  }
  for (const [b, p] of anchors) close[WARMUP_BARS + b] = p

  const emaOf = (period: number) => {
    const k = 2 / (period + 1)
    let e = close[0]
    return close.map((v, i) => (e = i === 0 ? v : v * k + e * (1 - k)))
  }
  /**
   * Shape comes from the closes; the LAST value is pinned to the declared
   * EMA. Without this the drawn line can sit on the opposite side of price
   * from the state the badge asserts — the chart would contradict the label.
   */
  const pinTo = (curve: number[], declared: number) => {
    const last = curve[curve.length - 1]
    if (!last || !Number.isFinite(declared)) return curve
    const scale = declared / last
    return curve.map((v) => v * scale)
  }
  const e20 = pinTo(emaOf(20), a.trend.ema20)
  const e200 = pinTo(emaOf(200), a.trend.ema200)

  const candles: Candle[] = []
  for (let b = 0; b < VISIBLE_BARS; b++) {
    const i = WARMUP_BARS + b
    const o = close[i - 1]
    const c = close[i]
    const hi0 = Math.max(o, c)
    const lo0 = Math.min(o, c)
    const rg = Math.max(hi0 - lo0, c * 0.0022)
    let h = hi0 + rg * (0.12 + rnd() * 0.55)
    let l = lo0 - rg * (0.12 + rnd() * 0.55)
    if (b === BAR_FOMO_HIGH) h = fh
    if (b === BAR_WICK) l = wickLow
    if (b === BAR_STRUCTURAL_LOW) l = sl * 0.9985

    let vol = 0.7 + rnd() * 0.5
    if (b >= 40 && b <= 46) vol = 1.5 + rnd() * 0.8
    if (b >= 47 && b <= 56) vol = 3.4 + rnd() * 2.6
    if (b >= 57 && b <= 78) vol = 1.4 + rnd() * 1.0

    candles.push({
      t: SERIES_START + b * BAR_MS,
      o, h, l, c,
      v: vol * 1e5,
      takerBuyBase: vol * 1e5 * a.flow.takerBuyRatio,
    })
  }

  const levels: RecoveryLevel[] = [
    { pct: 100, kind: 'FOMO_HIGH', price: fh, reached: recoveryPct >= 100 },
    { pct: 80, kind: 'RECOVERY', price: lvl(80), reached: maxRecoveryPct >= 80 },
    { pct: 50, kind: 'RECOVERY', price: lvl(50), reached: maxRecoveryPct >= 50 },
    { pct: 25, kind: 'RECOVERY', price: lvl(25), reached: maxRecoveryPct >= 25 },
    { pct: null, kind: 'STRUCTURAL_LOW', price: sl, reached: true },
    { pct: null, kind: 'WICK_LOW', price: wickLow, reached: true },
  ]

  const at = (b: number) => SERIES_START + b * BAR_MS
  const markers: SymbolSeries['markers'] = [
    { kind: 'FOMO_HIGH', t: at(BAR_FOMO_HIGH), price: fh, label: 'FOMO HIGH' },
    { kind: 'FLASH_CRASH', t: at(49), price: close[WARMUP_BARS + 49], label: 'FLASH CRASH' },
    { kind: 'WICK_LOW', t: at(BAR_WICK), price: wickLow, label: 'WICK LOW' },
    { kind: 'STRUCTURAL_LOW', t: at(BAR_STRUCTURAL_LOW), price: sl, label: 'STRUCTURAL LOW' },
  ]
  for (const [h, pct] of reached) {
    if (h === null) continue
    markers.push({
      kind: (`T${pct}` as SymbolSeries['markers'][number]['kind']),
      t: at(barOf(h)), price: lvl(pct), label: `T${pct}`,
    })
  }
  /**
   * EMA200 interaction is DECLARED by the model, not re-detected here. A
   * symbol whose state is EMA200_REJECTED must never draw a reclaim marker,
   * and the only way to guarantee that is to read the state rather than the
   * pixels. The real backend owns this state machine (BACKEND_CONTRACT §6).
   */
  const barAt = (ms: number) =>
    Math.max(0, Math.min(VISIBLE_BARS - 1, Math.round((ms - SERIES_START) / BAR_MS)))
  const closeAt = (bar: number) => close[WARMUP_BARS + bar]

  const { ema200TestedAt, ema200ReclaimedAt, ema200RejectedAt } = a.trend
  if (ema200ReclaimedAt !== null) {
    const b = barAt(ema200ReclaimedAt)
    markers.push({ kind: 'EMA200_RECLAIM', t: at(b), price: closeAt(b), label: 'EMA200 RECLAIM' })
  } else if (ema200TestedAt !== null) {
    const b = barAt(ema200TestedAt)
    markers.push({ kind: 'EMA200_TEST', t: at(b), price: closeAt(b), label: 'EMA200 TEST' })
  }
  if (ema200RejectedAt !== null) {
    const b = barAt(ema200RejectedAt)
    markers.push({ kind: 'EMA200_REJECTED', t: at(b), price: closeAt(b), label: 'EMA200 REJECTED' })
  }
  // Never reached EMA200 but did bounce: the give-back is the story.
  if (
    ema200ReclaimedAt === null &&
    ema200TestedAt === null &&
    maxRecoveryPct > recoveryPct + 2
  ) {
    const b = peakBar
    markers.push({ kind: 'FAILED_BOUNCE', t: at(b), price: closeAt(b), label: 'FAILED BOUNCE' })
  }
  if (recoveryPct >= 100 && t100Hours !== null) {
    markers.push({ kind: 'NEW_HIGH', t: at(barOf(t100Hours)), price: fh, label: 'NEW HIGH' })
  }
  markers.sort((x, y) => x.t - y.t)

  return {
    symbol: a.symbol,
    interval: '15m',
    candles,
    ema20: e20.slice(WARMUP_BARS),
    ema200: e200.slice(WARMUP_BARS),
    levels,
    markers,
  }
}

/* ───────────────────── market aggregates ───────────────────── */

const median = (xs: number[]) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const EVENT: MarketEvent = {
  id: 'EVT-2608-21A',
  status: 'ACTIVE',
  regime: 'ROTATION',
  regimeSince: Date.UTC(2026, 7, 22, 12, 40),
  startedAt: EVENT_START,
  eventOnsetAt: EVENT_START,
  eventDetectedAt: EVENT_START + 15 * 60_000,
  stressPeakAt: EVENT_START + 45 * 60_000,
  closedAt: null,
  interval: '15m',
  universeSize: UNIVERSE,
  medianDrawdownPct: -18.7,
  medianRecoveryPct: 61.4,
  severeCrashCount: 87,
  newHighCount: 19,
  recoveryP25Pct: 38.2,
  recoveryP75Pct: 84.9,
  phases: [
    { regime: 'FOMO', startedAt: Date.UTC(2026, 7, 19, 6, 0), endedAt: EVENT_START, headline: 'FOMO', detail: '60h of breadth expansion into the market high.' },
    { regime: 'DELEVERAGING', startedAt: EVENT_START, endedAt: Date.UTC(2026, 7, 21, 22, 30), headline: 'DELEVERAGING', detail: 'Breadth above EMA20 collapsed from 71.4% to 4.2% in 34 minutes.' },
    { regime: 'EARLY_RECOVERY', startedAt: Date.UTC(2026, 7, 21, 22, 30), endedAt: Date.UTC(2026, 7, 22, 6, 15), headline: 'EARLY RECOVERY', detail: 'Median recovery crossed 25%; taker buy flipped above 0.50 across 61% of the universe.' },
    { regime: 'BROAD_RECOVERY', startedAt: Date.UTC(2026, 7, 22, 6, 15), endedAt: Date.UTC(2026, 7, 22, 12, 40), headline: 'BROAD RECOVERY', detail: 'More than half the universe reclaimed EMA20; median recovery crossed 50%.' },
    { regime: 'ROTATION', startedAt: Date.UTC(2026, 7, 22, 12, 40), endedAt: null, headline: 'ROTATION', detail: 'Recovery dispersion (IQR) widened to 46.7pp while the median held above 50% — capital is concentrating, not lifting broadly.' },
  ],
}

const BREADTH: BreadthMetric[] = [
  { key: 'ABOVE_EMA200', label: 'Price > EMA200', pct: 34.2, count: 97, universeSize: UNIVERSE, delta1hPp: 4.6, inverted: false },
  { key: 'ABOVE_EMA20', label: 'Price > EMA20', pct: 68.7, count: 195, universeSize: UNIVERSE, delta1hPp: 2.1, inverted: false },
  { key: 'RECOVERY_GT_50', label: 'Recovery > 50%', pct: 65.1, count: 185, universeSize: UNIVERSE, delta1hPp: 6.3, inverted: false },
  { key: 'RECOVERY_GT_80', label: 'Recovery > 80%', pct: 23.6, count: 67, universeSize: UNIVERSE, delta1hPp: 3.9, inverted: false },
  { key: 'NEW_HIGH', label: 'New high vs FOMO', pct: 6.7, count: 19, universeSize: UNIVERSE, delta1hPp: 1.4, inverted: false },
  { key: 'BELOW_CRASH_MIDPOINT', label: 'Below crash midpoint', pct: 34.9, count: 99, universeSize: UNIVERSE, delta1hPp: -6.3, inverted: true },
]

const RECOVERY_DISTRIBUTION: Distribution = {
  median: 61.4, p25: 38.2, p75: 84.9,
  buckets: [
    { key: '<20%', lower: 0, upper: 20, count: 31, pct: 10.9 },
    { key: '20-50%', lower: 20, upper: 50, count: 68, pct: 23.9 },
    { key: '50-80%', lower: 50, upper: 80, count: 118, pct: 41.6 },
    { key: '80-100%', lower: 80, upper: 100, count: 48, pct: 16.9 },
    { key: '>100%', lower: 100, upper: null, count: 19, pct: 6.7 },
  ],
}

const CRASH_DISTRIBUTION: Distribution = {
  median: -18.7, p25: -16.4, p75: -27.9,
  buckets: [
    { key: '15-20%', lower: 15, upper: 20, count: 152, pct: 53.5, severity: 'MILD' },
    { key: '20-30%', lower: 20, upper: 30, count: 45, pct: 15.8, severity: 'CRASH' },
    { key: '30-50%', lower: 30, upper: 50, count: 74, pct: 26.1, severity: 'SEVERE' },
    { key: '>50%', lower: 50, upper: null, count: 13, pct: 4.6, severity: 'EXTREME' },
  ],
}

/**
 * 48h breadth history at the model interval. Shaped through the phase
 * boundaries the event already declares, so the three series, the phase
 * shading and the regime track can never disagree.
 */
function buildBreadthTimeline(): BreadthTimelinePoint[] {
  const SPAN_MS = 48 * 3600_000
  const start = NOW - SPAN_MS
  const points = Math.floor(SPAN_MS / BAR_MS) + 1

  // [timestamp, aboveEma20, aboveEma200, recoveryGt50]
  const keyframes: [number, number, number, number][] = [
    [start, 70.2, 63.8, 0],
    [EVENT_START - 30 * 60_000, 71.4, 66.0, 0],
    [EVENT_START + 34 * 60_000, 4.2, 6.0, 0],
    [EVENT_START + 2 * 3600_000, 22.0, 9.0, 1.0],
    [Date.UTC(2026, 7, 21, 22, 30), 31.0, 12.0, 26.0],
    [Date.UTC(2026, 7, 22, 6, 15), 52.0, 23.0, 50.0],
    [Date.UTC(2026, 7, 22, 12, 40), 63.0, 30.0, 58.0],
    [NOW, 68.7, 34.2, 65.1],
  ]

  const jitter = lcg(9091)
  const regimeAt = (t: number): MarketRegime => {
    for (const ph of EVENT.phases) {
      if (t >= ph.startedAt && (ph.endedAt === null || t < ph.endedAt)) return ph.regime
    }
    return EVENT.phases[0].regime
  }

  const out: BreadthTimelinePoint[] = []
  for (let i = 0; i < points; i++) {
    const t = start + i * BAR_MS
    let k = 0
    while (k < keyframes.length - 2 && t > keyframes[k + 1][0]) k++
    const [t0, a0, b0, c0] = keyframes[k]
    const [t1, a1, b1, c1] = keyframes[k + 1]
    const raw = (t - t0) / Math.max(1, t1 - t0)
    const f = Math.min(1, Math.max(0, raw))
    const ease = f * f * (3 - 2 * f)
    const noise = (jitter() - 0.5) * 2.2
    const at = (from: number, to: number) =>
      clamp(from + (to - from) * ease + (i === points - 1 ? 0 : noise), 0, 100)
    out.push({
      t,
      aboveEma20Pct: at(a0, a1),
      aboveEma200Pct: at(b0, b1),
      recoveryGt50Pct: at(c0, c1),
      regime: regimeAt(t),
    })
  }
  return out
}

const BREADTH_TIMELINE = buildBreadthTimeline()

const SECTORS: OverviewSnapshot['sectors'] = [
  { sector: 'AI', count: 34, medianRecoveryPct: 79.6, aboveEma200Pct: 52.9, medianAlphaPct: 6.8, leaderCount: 6, trend: 'ROTATING_IN' },
  { sector: 'Meme', count: 41, medianRecoveryPct: 68.4, aboveEma200Pct: 39.0, medianAlphaPct: 2.6, leaderCount: 4, trend: 'ROTATING_IN' },
  { sector: 'DeFi', count: 52, medianRecoveryPct: 63.1, aboveEma200Pct: 34.6, medianAlphaPct: 0.9, leaderCount: 3, trend: 'IN_LINE' },
  { sector: 'Other', count: 54, medianRecoveryPct: 58.7, aboveEma200Pct: 31.5, medianAlphaPct: -0.4, leaderCount: 2, trend: 'IN_LINE' },
  { sector: 'L1', count: 48, medianRecoveryPct: 54.2, aboveEma200Pct: 27.1, medianAlphaPct: -1.8, leaderCount: 2, trend: 'LAGGING' },
  { sector: 'L2', count: 26, medianRecoveryPct: 46.8, aboveEma200Pct: 21.4, medianAlphaPct: -3.4, leaderCount: 1, trend: 'LAGGING' },
  { sector: 'Gaming', count: 29, medianRecoveryPct: 41.2, aboveEma200Pct: 13.8, medianAlphaPct: -5.9, leaderCount: 0, trend: 'ROTATING_OUT' },
]

function quadrantOf(pct: number, alpha: number): Quadrant {
  if (pct >= 50 && alpha > 0) return 'LEADER'
  if (pct >= 50) return 'MARKET_BETA'
  if (alpha > 0) return 'EARLY_TURN'
  return 'LAGGARD'
}

/* ───────────────────── query + repository ──────────────────── */

const QUICK: Record<string, (a: RecoveryAsset) => boolean> = {
  LEADERS: a => a.trend.state === 'LEADER',
  STRONG_RECOVERY: a => a.recovery.recoveryPct >= 80,
  EMA200_RECLAIM: a => a.trend.state === 'RECLAIM' || a.trend.state === 'TREND_RECOVERED',
  EMA200_REJECTED: a => a.trend.state === 'EMA200_REJECTED',
  NEW_HIGH: a => a.recovery.state === 'NEW_HIGH',
  EXTREME_CRASH: a => a.crash.severity === 'EXTREME',
  HIGH_ALPHA: a => a.relative.alphaZ >= 1.5,
  LOSING_BID: a => a.relative.alphaZ <= -1,
}

const SORTERS: Record<string, (a: RecoveryAsset) => number | string> = {
  rotationRank: a => a.rotationRank,
  symbol: a => a.symbol,
  lastPrice: a => a.lastPrice,
  change24hPct: a => a.change24hPct ?? Number.NEGATIVE_INFINITY,
  drawdownPct: a => a.crash.drawdownPct,
  recoveryPct: a => a.recovery.recoveryPct,
  recoveryPercentile: a => a.recovery.recoveryPercentile,
  t80Hours: a => a.recovery.t80Hours ?? Number.POSITIVE_INFINITY,
  deleveragingAlphaPct: a => a.relative.deleveragingAlphaPct,
  alphaZ: a => a.relative.alphaZ,
  vsSectorPct: a => a.relative.vsSectorPct ?? Number.NEGATIVE_INFINITY,
  volumeZ: a => a.flow.volumeZ ?? Number.NEGATIVE_INFINITY,
  takerBuyRatio: a => a.flow.takerBuyRatio ?? Number.NEGATIVE_INFINITY,
}

const wrap = <T,>(data: T): Snapshot<T> => ({ data, computedAt: NOW, stale: false })
const delay = (ms = 140) => new Promise(r => setTimeout(r, ms))

export class MockRotationRepository implements RotationRepository {
  private watchlist = ['ACEUSDT', 'TAOUSDT', 'PENDLEUSDT', 'SUIUSDT', 'INJUSDT', 'WIFUSDT', 'BONKUSDT']

  async getHealth(): Promise<HealthStatus> {
    await delay(40)
    return {
      ok: true,
      ready: true,
      modelReady: true,
      building: false,
      lastError: null,
      computedAt: NOW,
      universe: { discovered: UNIVERSE, loaded: UNIVERSE, failed: 0, requests: UNIVERSE + 6 },
      noEventCandidate: null,
    }
  }

  async getActiveEvent() { await delay(); return wrap<MarketEvent | null>(EVENT) }
  async listEvents() { await delay(); return wrap([EVENT]) }

  async getOverview(): Promise<Snapshot<OverviewSnapshot>> {
    await delay(220)
    const byAlpha = [...ASSETS].sort(
      (a, b) => b.relative.deleveragingAlphaPct - a.relative.deleveragingAlphaPct,
    )
    return wrap({
      event: EVENT,
      breadth: { eventId: EVENT.id, metrics: BREADTH, timeline: BREADTH_TIMELINE },
      recoveryDistribution: RECOVERY_DISTRIBUTION,
      crashDistribution: CRASH_DISTRIBUTION,
      sectors: SECTORS,
      topAlpha: byAlpha.slice(0, 6),
      bottomAlpha: byAlpha.slice(-6).reverse(),
    })
  }

  async queryRotation(q: RotationQuery): Promise<Snapshot<RotationPage>> {
    await delay()
    const search = (q.search ?? '').toUpperCase()
    let rows = ASSETS.filter(a => {
      if (q.sector && q.sector !== 'All' && a.sector !== q.sector) return false
      if (search && !a.base.startsWith(search)) return false
      if (q.quickFilter && !QUICK[q.quickFilter]?.(a)) return false
      if (q.minLiquidityUsd && (a.quoteVolume24h ?? -Infinity) < q.minLiquidityUsd) return false
      if (q.crashSeverity?.length && !q.crashSeverity.includes(a.crash.severity)) return false
      if (q.recoveryState?.length && !q.recoveryState.includes(a.recovery.state)) return false
      if (q.emaState?.length && !q.emaState.includes(a.trend.state)) return false
      if (q.minVolumeZ !== undefined && (a.flow.volumeZ ?? -Infinity) < q.minVolumeZ) return false
      return true
    })

    const get = SORTERS[q.sortKey ?? 'rotationRank'] ?? SORTERS.rotationRank
    const dir = q.sortDir === 'desc' ? -1 : 1
    rows = [...rows].sort((a, b) => {
      const x = get(a), y = get(b)
      if (typeof x === 'string' || typeof y === 'string') {
        return String(x) < String(y) ? -dir : String(x) > String(y) ? dir : 0
      }
      return (x - y) * dir
    })

    return wrap({
      rows,
      matched: rows.length,
      universeSize: UNIVERSE,
      summary: {
        medianRecoveryPct: median(rows.map(r => r.recovery.recoveryPct)),
        medianAlphaPct: median(rows.map(r => r.relative.deleveragingAlphaPct)),
        aboveEma200Count: rows.filter(r => r.trend.aboveEma200).length,
        newHighCount: rows.filter(r => r.recovery.state === 'NEW_HIGH').length,
      },
    })
  }

  async getSymbolDetail(_eventId: string, symbol: string): Promise<Snapshot<SymbolDetail>> {
    await delay(180)
    const asset = BY_SYMBOL.get(symbol)
    if (!asset) throw new Error(`SYMBOL_NOT_IN_EVENT: ${symbol}`)
    const series = buildSeries(asset)

    const lowIdx = BAR_STRUCTURAL_LOW
    const t: number[] = []
    const sym: number[] = []
    const btc: number[] = []
    const eth: number[] = []
    const sectorMedian: number[] = []
    const base = series.candles[lowIdx].c
    const alpha = asset.relative.deleveragingAlphaPct
    for (let b = lowIdx; b < series.candles.length; b++) {
      const f = (b - lowIdx) / (series.candles.length - 1 - lowIdx)
      t.push(series.candles[b].t)
      sym.push((series.candles[b].c / base) * 100)
      btc.push(100 + (0.4 - alpha * 0.046) * f)
      eth.push(100 + (alpha * 0.213 - 0.6) * f)
      sectorMedian.push(100 + (alpha - (asset.relative.vsSectorPct ?? 0)) * f)
    }

    const range = asset.crash.fomoHigh - asset.crash.structuralLow
    const recoveryPath = series.candles.slice(lowIdx).map((c, i) => ({
      hoursSinceLow: i * 0.25,
      recoveryPct: ((c.c - asset.crash.structuralLow) / range) * 100,
    }))

    return wrap({ asset, series, relativeStrength: { t, symbol: sym, btc, eth, sectorMedian }, recoveryPath })
  }

  async getMarketMap(_eventId: string, sector?: Sector | 'All', minLiquidityUsd = 0) {
    await delay()
    const rows = ASSETS.filter(a => (!sector || sector === 'All' || a.sector === sector)
      && (!minLiquidityUsd || (a.quoteVolume24h !== null && a.quoteVolume24h >= minLiquidityUsd)))
    const points: MarketMapPoint[] = rows.map(a => ({
      symbol: a.symbol,
      base: a.base,
      sector: a.sector,
      x: a.recovery.recoveryPercentile,
      y: a.relative.deleveragingAlphaPct,
      size: a.quoteVolume24h ?? 0,
      emaState: a.trend.state,
      recoveryPct: a.recovery.recoveryPct,
      quadrant: quadrantOf(a.recovery.recoveryPercentile, a.relative.deleveragingAlphaPct),
    }))
    const quadrants: QuadrantAggregate[] = (
      ['EARLY_TURN', 'LEADER', 'LAGGARD', 'MARKET_BETA'] as Quadrant[]
    ).map(quadrant => {
      const set = points.filter(p => p.quadrant === quadrant)
      return {
        quadrant,
        count: set.length,
        medianRecoveryPct: median(set.map(p => p.recoveryPct)),
        medianAlphaPct: median(set.map(p => p.y)),
      }
    })
    return wrap({ points, quadrants })
  }

  async getWatchlist() { await delay(60); return wrap([...this.watchlist]) }
  async setWatchlist(symbols: string[]) { this.watchlist = [...symbols] }

  async queryArbitrage(kind: ArbitrageKind): Promise<Snapshot<ArbitrageOpportunity[]>> {
    throw Object.assign(new Error(`NOT_IMPLEMENTED: arbitrage/${kind}`), { code: 'NOT_IMPLEMENTED' })
  }

  subscribeFeedStatus(cb: (s: FeedStatus) => void) {
    cb({ state: 'CONNECTED', latencyMs: 18, lastMessageAt: NOW })
    return () => {}
  }

  subscribeRotation(_eventId: string, _cb: (rows: RecoveryAsset[]) => void) {
    return () => {}
  }
}

export const mockRepository = new MockRotationRepository()
export { ASSETS as mockAssets, EVENT as mockEvent, UNIVERSE, SECTOR_SIZES }
