import type { Candle, MarketEvent } from '../../handoff/types.ts'
import type { RecoveryModelConfig } from '../config/modelSettings.ts'
import { findAnchors } from './anchors.ts'
import { FIB_PCTS, R_PCTS, atOrAboveLevel, fibBreadth, fibStats, type FibPath } from './fibStats.ts'

export const BAR_MS = 900_000
export const MAX_HOURS = 168
export const FORMATION_HOURS = 6
export interface ReplayPath extends FibPath {
  detectedAt: number
  opens: number[]
}
export interface FibEvent {
  eventId: string
  detectedAt: number
  requested: number
  paths: ReplayPath[]
}
type Settings = Pick<RecoveryModelConfig, 'preCrashLookbackHours' | 'minSymbolDrawdownPct' | 'structuralLowConfirmBars'>
type EventClock = Pick<MarketEvent, 'id' | 'eventOnsetAt' | 'eventDetectedAt'>
type Bar = Pick<Candle, 't' | 'o' | 'h' | 'l' | 'c'> & { closeTime?: number }
const positive = (n: number) => Number.isFinite(n) && n > 0

/** Use the first eligible prefix, never the low selected by the final snapshot.
 * Stop at a gap. A later bad/missing candle cannot erase an earlier result. */
export function freezePath(event: EventClock, symbol: string, sector: string, candles: Bar[],
  settings: Settings, asOf: number): ReplayPath | null {
  const { id: eventId, eventOnsetAt: onset, eventDetectedAt: detectedAt } = event
  const { preCrashLookbackHours, structuralLowConfirmBars, minSymbolDrawdownPct } = settings
  if (!Number.isSafeInteger(detectedAt) || !Number.isSafeInteger(onset) || onset > detectedAt ||
    !Number.isSafeInteger(asOf) || asOf < detectedAt) return null
  const start = onset - preCrashLookbackHours * 3_600_000
  const first = candles.findIndex(c => c.t === start)
  if (first < 0) return null
  const prefix: Bar[] = []
  let path: ReplayPath | null = null
  for (let i = first; i < candles.length; i++) {
    const c = candles[i]
    const at = c.t + BAR_MS - 1
    if (at > asOf || c.t !== start + (i - first) * BAR_MS || (c.closeTime != null && c.closeTime !== at) ||
      ![c.o, c.h, c.l, c.c].every(positive) || c.h < Math.max(c.o, c.c) || c.l > Math.min(c.o, c.c)) break
    if (!path) {
      if (at > detectedAt + FORMATION_HOURS * 3_600_000) break
      prefix.push(c)
      if (at < detectedAt) continue
      const found = findAnchors(prefix, onset, preCrashLookbackHours, structuralLowConfirmBars)
      if (!found.ok) continue
      const { structuralLow: low, fomoHigh: high } = found.value
      if (low >= high || (high - low) / high * 100 < minSymbolDrawdownPct) continue
      path = { eventId, symbol, sector, detectedAt, knownAt: at, high, low, opens: [], closes: [] }
    }
    path.opens.push(c.o)
    path.closes.push(c.c)
    if (path.closes.length === MAX_HOURS * 4 + 1) break
  }
  return path
}

export function buildFibEvent(event: EventClock, assets: readonly {symbol: string; sector: string}[],
  candlesFor: (symbol: string) => Bar[] | undefined, settings: Settings, asOf: number): FibEvent {
  const paths: ReplayPath[] = []
  for (const asset of assets) {
    const candles = candlesFor(asset.symbol)
    if (!candles) continue
    const path = freezePath(event, asset.symbol, asset.sector, candles, settings, asOf)
    if (path) paths.push(path)
  }
  return { eventId: event.id, detectedAt: event.eventDetectedAt, requested: assets.length, paths }
}

const mean = (xs: number[]) => xs.length ? xs.reduce((a,b) => a + b, 0) / xs.length : null
export const thresholds = [...new Set<number>([...R_PCTS, ...FIB_PCTS])].sort((a,b) => a - b)
export const grid = (pct: number) => R_PCTS.includes(pct)
  ? FIB_PCTS.includes(pct) ? 'R + Fib' : 'R' : 'Fib'

/** One independent long per level and path. Signals use closed bars, fills
 * use the next open. A fixed exit avoids giving early signals extra data. */
function simulate(path: ReplayPath, pct: number, horizonHours: number, costBps: number) {
  const last = horizonHours * 4
  if (path.closes.length <= last) return null
  const price = path.low + (path.high - path.low) * pct / 100
  const signal = path.closes.findIndex((close, i) => i < last && atOrAboveLevel(close, path, pct))
  if (signal < 0) return null
  const entry = path.opens[signal + 1], exit = path.closes[last]
  const cost = costBps / 10_000
  const netPct = (exit * (1 - cost) / (entry * (1 + cost)) - 1) * 100
  return {
    eventId: path.eventId, symbol: path.symbol, sector: path.sector, pct, grid: grid(pct),
    knownAt: path.knownAt, signalAt: path.knownAt + BAR_MS * signal,
    entryAt: path.knownAt + BAR_MS * signal + 1, exitAt: path.knownAt + BAR_MS * last,
    price, entry, exit, grossPct: (exit / entry - 1) * 100, netPct,
    adverseClosePct: Math.min(0, (Math.min(...path.closes.slice(signal + 1, last + 1)) / entry - 1) * 100),
  }
}

export function fibStudy(paths: ReplayPath[], hours: number, costBps: number) {
  if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS ||
    !Number.isFinite(costBps) || costBps < 0 || costBps > 1000) throw new Error('Invalid horizon or one-way cost')
  for (const path of paths) {
    if (!Number.isSafeInteger(path.detectedAt) || path.detectedAt > path.knownAt ||
        path.opens.length !== path.closes.length || !path.opens.every(positive)) throw new Error('Invalid execution data')
  }
  const stats = fibStats(paths, hours)
  const complete = paths.filter(p => p.closes.length > hours * 4)
  const breadth = fibBreadth(complete.map(p => ({ ...p, closes: p.closes.slice(0, hours * 4 + 1) })))
  const trades: NonNullable<ReturnType<typeof simulate>>[] = []
  const eventMeans = new Map<number, Map<string, number>>()
  const strategies = thresholds.map(pct => {
    const byEvent = new Map<string, number[]>()
    const returns: number[] = []
    const adverse: number[] = []
    for (const path of complete) {
      const trade = simulate(path, pct, hours, costBps)
      if (trade) {
        trades.push(trade)
        returns.push(trade.netPct)
        adverse.push(trade.adverseClosePct)
      }
      const cohort = byEvent.get(path.eventId) ?? []
      cohort.push(trade?.netPct ?? 0)
      byEvent.set(path.eventId, cohort)
    }
    const means = new Map([...byEvent].map(([id, values]) => [id, mean(values)!]))
    eventMeans.set(pct, means)
    return { pct, grid: grid(pct), trades: returns.length, events: byEvent.size,
      winPct: returns.length ? returns.filter(v => v > 0).length / returns.length * 100 : null,
      meanNetPct: mean(returns), meanAdverseClosePct: mean(adverse),
      equalEventPct: mean([...means.values()]) }
  })
  // Paired event spreads include every complete symbol on both sides.
  // Missing fills contribute zero. No ranking or tuning on the test period.
  const comparisons = [[23.6,25],[38.2,50],[61.8,50],[78.6,80]].map(([fib,r]) => {
    const baseline = eventMeans.get(r)!
    const spreads = [...eventMeans.get(fib)!].map(([id, value]) => value - baseline.get(id)!)
    return { fib, r, events: spreads.length, meanSpreadPp: mean(spreads),
      wins: spreads.filter(n => n > 0).length, ties: spreads.filter(n => n === 0).length }
  })
  return { hours, costBps, stats, breadth, strategies, trades, comparisons }
}

// Assign by detection, purge whole events whose observation window could cross the boundary.
export function splitEvents(events: FibEvent[], splitAt: number, hours: number) {
  const train: FibEvent[] = [], test: FibEvent[] = [], purged: FibEvent[] = []
  for (const event of events) {
    if (event.detectedAt >= splitAt) test.push(event)
    else if (event.detectedAt + (FORMATION_HOURS + hours) * 3_600_000 >= splitAt) purged.push(event)
    else train.push(event)
  }
  return { train, test, purged }
}

export interface FibBundle {
  version: 'fib-v1'
  hours?: number
  costBps?: number
  splitAt: number
  events: FibEvent[]
}

// Use the same event population at every threshold. Keep the earlier event
// when another detector episode starts inside its potential holding window.
export function partitions(events: FibEvent[], splitAt: number, hours: number) {
  const kept: FibEvent[] = [], overlaps: FibEvent[] = []
  for (const event of [...events].sort((a,b) => a.detectedAt - b.detectedAt)) {
    const previous = kept.at(-1)
    if (previous && previous.detectedAt + (FORMATION_HOURS + hours) * 3_600_000 >= event.detectedAt) overlaps.push(event)
    else kept.push(event)
  }
  return { ...splitEvents(kept, splitAt, hours), overlaps, kept }
}

export function parseFibBundle(text: string): FibBundle {
  const bundle: FibBundle = JSON.parse(text)
  if (bundle?.version !== 'fib-v1' || !Number.isSafeInteger(bundle.splitAt) ||
      !Array.isArray(bundle.events) || bundle.events.length > 1000) throw new Error('Invalid Fib archive')
  if ((bundle.hours !== undefined && (!Number.isInteger(bundle.hours) || bundle.hours < 1 || bundle.hours > MAX_HOURS)) ||
      (bundle.costBps !== undefined && (!Number.isFinite(bundle.costBps) || bundle.costBps < 0 || bundle.costBps > 1000))) {
    throw new Error('Invalid study parameters')
  }
  const ids = new Set<string>()
  for (const e of bundle.events) {
    if (typeof e.eventId !== 'string' || !e.eventId.trim() || ids.has(e.eventId) ||
      !Number.isSafeInteger(e.requested) || !Number.isSafeInteger(e.detectedAt) || !Array.isArray(e.paths) ||
      e.requested < e.paths.length) throw new Error('Invalid Fib event')
    ids.add(e.eventId)
    for (const p of e.paths) {
      if (p.detectedAt !== e.detectedAt || p.eventId !== e.eventId ||
        p.knownAt > p.detectedAt + FORMATION_HOURS * 3_600_000 ||
        !Array.isArray(p.opens) || !Array.isArray(p.closes) || p.closes.length > MAX_HOURS * 4 + 1) {
        throw new Error('Invalid Fib series')
      }
    }
    fibStudy(e.paths, 1, 0)
  }
  return bundle
}
