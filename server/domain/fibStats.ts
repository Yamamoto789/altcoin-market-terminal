import { median } from './statistics.ts'

// Descriptive statistics for retracement levels, on 15m closes only. The
// anchors and the first close are known together. Only later closes are
// forward observations. Pure and portable: no clock, IO or Node dependency.

/** One symbol in one event. closes[0] is the close at knownAt, then one per 15m bar without gaps. */
export interface FibPath {
  eventId: string
  symbol: string
  sector: string
  /** Epoch ms at which high and low were both known. */
  knownAt: number
  high: number
  low: number
  closes: number[]
}

export interface FibLevelStats {
  pct: number
  /** Complete paths that closed at or above the level, knownAt included. */
  reached: number
  reachPct: number | null
  /** The part of `reached` that was already there at knownAt, so not a move that could be anticipated. */
  reachedAtKnown: number
  /** Hours from knownAt to the first reach, over reached paths only. */
  medianHours: number | null
  /** Reached, then closed below the level later. lossPct is of reached. */
  lost: number
  lossPct: number | null
  /** Lost, then closed at or above it again later. reclaimPct is of lost. */
  reclaimed: number
  reclaimPct: number | null
}

export interface FibTransition {
  from: number
  to: number
  /** Reached `from` while `to` had never been reached. */
  eligible: number
  /** Eligible paths that first reached `to` on a later bar. */
  hits: number
  ratePct: number | null
  /** First reached both on one bar. Excluded from eligible and hits. */
  sameBar: number
}

export interface FibStats {
  total: number
  /** Paths that cover the whole horizon. Every rate uses these only. */
  complete: number
  levels: FibLevelStats[]
  transitions: FibTransition[]
}

export interface FibBreadth {
  pct: number
  above: number
  abovePct: number | null
}

export const FIB_PCTS: readonly number[] = [23.6, 38.2, 50, 61.8, 78.6, 100]
export const R_PCTS: readonly number[] = [25, 50, 80, 100]

const LEVELS = [...new Set([...FIB_PCTS, ...R_PCTS])].sort((a, b) => a - b)
const BARS_PER_HOUR = 4

const share = (count: number, of: number) => of ? count / of * 100 : null

/**
 * A close exactly on the level is above it. The relative slack only absorbs
 * float error: 0.01 + 0.06 * 50% computes a hair over 0.04 and would miss that tick.
 */
export function atOrAboveLevel(close: number, { low, high }: Pick<FibPath, 'low' | 'high'>, pct: number): boolean {
  return close >= (low + (high - low) * pct / 100) * (1 - 1e-12)
}

function validate(paths: readonly FibPath[]) {
  const seen = new Set<string>()
  for (const { eventId, symbol, sector, knownAt, high, low, closes } of paths) {
    const fail = (reason: string): never => { throw new Error(`Invalid fib path ${eventId}/${symbol}: ${reason}`) }
    for (const [name, text] of Object.entries({ eventId, symbol, sector })) {
      if (typeof text !== 'string' || !text.trim()) fail(`${name} is empty`)
    }
    if (!Number.isSafeInteger(knownAt) || knownAt <= 0) fail('knownAt must be epoch milliseconds')
    if (!Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high <= low) fail('anchors must satisfy 0 < low < high')
    if (!Array.isArray(closes) || !closes.length) fail('closes must start at knownAt')
    // An index loop also catches holes, which array callbacks skip.
    for (let bar = 0; bar < closes.length; bar += 1) {
      if (!Number.isFinite(closes[bar]) || closes[bar] <= 0) fail(`close ${bar} is not a positive price`)
    }
    const key = JSON.stringify([eventId, symbol])
    if (seen.has(key)) fail('duplicate event and symbol')
    seen.add(key)
  }
}

/** First bar in [from, end] on the wanted side of the level, or -1. */
function findBar(path: FibPath, pct: number, above: boolean, from: number, end: number): number {
  for (let bar = from; bar <= end; bar += 1) {
    if (atOrAboveLevel(path.closes[bar], path, pct) === above) return bar
  }
  return -1
}

/**
 * Fixed-horizon rates over [knownAt, knownAt + horizonHours], both ends included.
 * Later closes are ignored, and truncated paths count only in `total`. Losses
 * and reclaims are those seen by the horizon, so a late reach has less time for them.
 */
export function fibStats(paths: readonly FibPath[], horizonHours: number): FibStats {
  const end = horizonHours * BARS_PER_HOUR
  if (!Number.isSafeInteger(end) || end <= 0) throw new Error('horizonHours must be a positive multiple of 0.25')
  validate(paths)
  const complete = paths.filter((path) => path.closes.length > end)
  // firsts[level][path] is the bar of the first reach, or -1.
  const firsts = LEVELS.map((pct) => complete.map((path) => findBar(path, pct, true, 0, end)))

  const levels = LEVELS.map((pct, level): FibLevelStats => {
    const bars: number[] = []
    let lost = 0, reclaimed = 0
    complete.forEach((path, index) => {
      const first = firsts[level][index]
      if (first < 0) return
      bars.push(first)
      const loss = findBar(path, pct, false, first + 1, end)
      if (loss < 0) return
      lost += 1
      if (findBar(path, pct, true, loss + 1, end) >= 0) reclaimed += 1
    })
    const reached = bars.length
    return {
      pct, reached, reachPct: share(reached, complete.length),
      reachedAtKnown: bars.filter((bar) => bar === 0).length,
      medianHours: reached ? median(bars) / BARS_PER_HOUR : null,
      lost, lossPct: share(lost, reached), reclaimed, reclaimPct: share(reclaimed, lost),
    }
  })

  const transitions = LEVELS.flatMap((from, a) => LEVELS.slice(a + 1).map((to, offset): FibTransition => {
    let eligible = 0, hits = 0, sameBar = 0
    firsts[a].forEach((start, index) => {
      if (start < 0) return
      const target = firsts[a + 1 + offset][index]
      if (target === start) { sameBar += 1; return }
      eligible += 1
      if (target >= 0) hits += 1
    })
    return { from, to, eligible, hits, ratePct: share(hits, eligible), sameBar }
  }))

  return { total: paths.length, complete: complete.length, levels, transitions }
}

/** Share of all paths, truncated ones included, whose latest close is at or above each level. */
export function fibBreadth(paths: readonly FibPath[]): FibBreadth[] {
  validate(paths)
  return LEVELS.map((pct) => {
    const above = paths.filter((path) => atOrAboveLevel(path.closes[path.closes.length - 1], path, pct)).length
    return { pct, above, abovePct: share(above, paths.length) }
  })
}
