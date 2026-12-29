import type { MarketCandle } from '../binance/types.ts'
import type { EventOnsetConfig, EventStressConfig } from '../config/model.ts'
import { mad, median, percentile } from './statistics.ts'

export interface MarketStressDiagnostic {
  /** Legacy bar-open label. Prefer the explicit time fields below. */
  timestamp: number
  barOpenAt: number
  barCloseAt: number
  knownAt: number
  medianDrawdownPct: number
  drawdownP25Pct: number
  drawdownP10Pct: number
  breadthDown10Pct: number
  breadthDown15Pct: number
  breadthDown20Pct: number
  breadthDown30Pct: number
  crossSectionDispersion: number
  eligibleSymbols: number
  totalSymbols: number
  coveragePct: number
  sufficientCoverage: boolean
  conditionsMet: number
  stressActive: boolean
}

export interface StressComponentPeak { at: number; value: number }

export interface EventEpisode {
  /** Legacy alias retained for the existing live repository contract. */
  startedAt: number
  eventOnsetAt: number
  eventDetectedAt: number
  stressPeakAt: number
  medianStressPeak: StressComponentPeak
  tailStressPeak: StressComponentPeak
  breadthStressPeak: StressComponentPeak
  endedAt: number | null
  recoveredAt: number | null
  startDiagnostic: MarketStressDiagnostic
  peakDiagnostic: MarketStressDiagnostic
  manual: boolean
}

export type CooldownStatus = 'NOT_STARTED' | 'INCOMPLETE' | 'COMPLETE'

/** Stress that returned while the cooldown kept the detector from opening an event. */
export interface CooldownStressWave {
  startedAt: number
  lastStressAt: number
  /** First bar of the confirmed inactive run, or null when the wave was still open. */
  clearedAt: number | null
  endedBy: 'CLEARED' | 'COOLDOWN_END' | 'HISTORY_END'
  stressBars: number
  /** Bars inside the wave that were absent or below the coverage floor. */
  unobservedBars: number
  /** First through last stress bar. A lower bound unless the wave cleared. */
  durationHours: number
  medianStressPeak: StressComponentPeak
  tailStressPeak: StressComponentPeak
  breadthStressPeak: StressComponentPeak
  /** The median drawdown was worse than the peak recorded for the event itself. */
  deeperThanEvent: boolean
}

export interface CooldownStressRecord {
  eventDetectedAt: number
  status: CooldownStatus
  /** Known-at time of the bar that confirmed the exit. */
  startedAt: number | null
  /** Known-at time of the last cooldown bar. Null when history stops first. */
  endedAt: number | null
  observedBars: number
  /** Stress on these bars is unknown. Zero waves does not rule it out. */
  unobservedBars: number
  waves: CooldownStressWave[]
}

export interface DetectEventOptions {
  windowBars: number
  stress: EventStressConfig
  onset: EventOnsetConfig
  minCoveragePct: number
  exitConfirmBars: number
  cooldownBars: number
  manualStartAt: number | null
  manualStressPeakAt: number | null
  intervalMs: number
  totalSymbols: number
}

const DEFAULT_ONSET: EventOnsetConfig = {
  maxLookbackBars: 16, minBreadth10Pct: 10, minBreadthAccelerationPct: 2, maxInactiveGapBars: 1,
}

function drawdownsAt(series: Map<string, MarketCandle[]>, timestamp: number, windowBars: number, intervalMs: number): { values: number[]; closeAt: number } {
  const values: number[] = []
  let closeAt = timestamp + intervalMs - 1
  for (const candles of series.values()) {
    const end = candles.findIndex((candle) => candle.t === timestamp)
    if (end < windowBars - 1) continue
    const window = candles.slice(end - windowBars + 1, end + 1)
    if (window.some((candle, index) => index > 0 && candle.t - window[index - 1].t !== intervalMs)) continue
    const highest = Math.max(...window.map((candle) => candle.h))
    if (highest > 0) {
      values.push(((candles[end].c - highest) / highest) * 100)
      closeAt = Math.max(closeAt, candles[end].closeTime)
    }
  }
  return { values, closeAt }
}

function conditionCount(diagnostic: Omit<MarketStressDiagnostic, 'conditionsMet' | 'stressActive'>, stress: EventStressConfig): number {
  const values: [number | undefined, boolean][] = [
    [stress.medianDrawdownPct, stress.medianDrawdownPct !== undefined && diagnostic.medianDrawdownPct <= stress.medianDrawdownPct],
    [stress.breadthDown10Pct, stress.breadthDown10Pct !== undefined && diagnostic.breadthDown10Pct >= stress.breadthDown10Pct],
    [stress.breadthDown15Pct, stress.breadthDown15Pct !== undefined && diagnostic.breadthDown15Pct >= stress.breadthDown15Pct],
    [stress.breadthDown20Pct, stress.breadthDown20Pct !== undefined && diagnostic.breadthDown20Pct >= stress.breadthDown20Pct],
  ]
  return values.filter(([configured, met]) => configured !== undefined && met).length
}

function broadConditionMet(diagnostic: Omit<MarketStressDiagnostic, 'conditionsMet' | 'stressActive'>, stress: EventStressConfig): boolean {
  return (stress.medianDrawdownPct !== undefined && diagnostic.medianDrawdownPct <= stress.medianDrawdownPct) ||
    (stress.breadthDown10Pct !== undefined && diagnostic.breadthDown10Pct >= stress.breadthDown10Pct)
}

export function stressDiagnosticFromValues(input: {
  barOpenAt: number; barCloseAt: number; values: number[]; totalSymbols: number
  stress: EventStressConfig; minCoveragePct: number
}): MarketStressDiagnostic {
  const eligibleSymbols = input.values.length
  const coveragePct = input.totalSymbols ? eligibleSymbols / input.totalSymbols * 100 : 0
  const base = {
    timestamp: input.barOpenAt, barOpenAt: input.barOpenAt, barCloseAt: input.barCloseAt, knownAt: input.barCloseAt,
    medianDrawdownPct: median(input.values), drawdownP25Pct: percentile(input.values, 0.25), drawdownP10Pct: percentile(input.values, 0.10),
    breadthDown10Pct: eligibleSymbols ? input.values.filter((value) => value <= -10).length / eligibleSymbols * 100 : 0,
    breadthDown15Pct: eligibleSymbols ? input.values.filter((value) => value <= -15).length / eligibleSymbols * 100 : 0,
    breadthDown20Pct: eligibleSymbols ? input.values.filter((value) => value <= -20).length / eligibleSymbols * 100 : 0,
    breadthDown30Pct: eligibleSymbols ? input.values.filter((value) => value <= -30).length / eligibleSymbols * 100 : 0,
    crossSectionDispersion: mad(input.values), eligibleSymbols, totalSymbols: input.totalSymbols, coveragePct,
    sufficientCoverage: coveragePct >= input.minCoveragePct,
  }
  const conditionsMet = conditionCount(base, input.stress)
  const broadEnough = !input.stress.requireBroadCondition || broadConditionMet(base, input.stress)
  return { ...base, conditionsMet, stressActive: base.sufficientCoverage && broadEnough && conditionsMet >= input.stress.minimumConditions }
}

export function marketStressDiagnostics(
  series: Map<string, MarketCandle[]>, windowBars: number, stress: EventStressConfig, minCoveragePct: number,
  totalSymbols = series.size, intervalMs = 15 * 60_000,
): MarketStressDiagnostic[] {
  const crossSections = new Map<number, { values: number[]; closeAt: number }>()
  for (const candles of series.values()) {
    const deque: number[] = []
    let first = 0
    const gapPrefix = [0]
    for (let index = 0; index < candles.length; index += 1) {
      gapPrefix.push(gapPrefix[index] + (index > 0 && candles[index].t - candles[index - 1].t !== intervalMs ? 1 : 0))
      while (first < deque.length && deque[first] <= index - windowBars) first += 1
      while (deque.length > first && candles[deque.at(-1)!].h <= candles[index].h) deque.pop()
      deque.push(index)
      if (index < windowBars - 1) continue
      const from = index - windowBars + 1
      if (gapPrefix[index + 1] - gapPrefix[from + 1] > 0) continue
      const high = candles[deque[first]].h
      if (high <= 0) continue
      const current = crossSections.get(candles[index].t) ?? { values: [], closeAt: candles[index].closeTime }
      current.values.push((candles[index].c - high) / high * 100)
      current.closeAt = Math.max(current.closeAt, candles[index].closeTime)
      crossSections.set(candles[index].t, current)
    }
  }
  return [...crossSections].sort(([a], [b]) => a - b).map(([timestamp, crossSection]) =>
    stressDiagnosticFromValues({ barOpenAt: timestamp, barCloseAt: crossSection.closeAt, values: crossSection.values, totalSymbols, stress, minCoveragePct }),
  )
}

function estimateOnset(diagnostics: MarketStressDiagnostic[], detectedIndex: number, config: EventOnsetConfig): MarketStressDiagnostic {
  let onset = diagnostics[detectedIndex]
  let inactiveGap = 0
  const earliest = Math.max(0, detectedIndex - config.maxLookbackBars)
  for (let index = detectedIndex - 1; index >= earliest; index -= 1) {
    const current = diagnostics[index]
    const next = diagnostics[index + 1]
    if (current.barCloseAt + 1 !== next.barOpenAt) break
    const deterioration = current.sufficientCoverage && (
      current.breadthDown10Pct >= config.minBreadth10Pct ||
      next.breadthDown10Pct - current.breadthDown10Pct >= config.minBreadthAccelerationPct
    )
    if (deterioration) { onset = current; inactiveGap = 0 }
    else if (++inactiveGap > config.maxInactiveGapBars) break
  }
  return onset
}

const minimumPeak = (items: MarketStressDiagnostic[], value: (item: MarketStressDiagnostic) => number) =>
  items.reduce((best, item) => value(item) < value(best) ? item : best)
const maximumPeak = (items: MarketStressDiagnostic[], value: (item: MarketStressDiagnostic) => number) =>
  items.reduce((best, item) => value(item) > value(best) ? item : best)

function buildEpisode(
  diagnostics: MarketStressDiagnostic[], detectedIndex: number, lastStressIndex: number, recoveredIndex: number | null,
  onset: EventOnsetConfig, manual: boolean,
): EventEpisode {
  const detected = diagnostics[detectedIndex]
  const onsetDiagnostic = estimateOnset(diagnostics, detectedIndex, onset)
  const eligible = diagnostics.slice(detectedIndex, lastStressIndex + 1).filter((item) => item.sufficientCoverage)
  const candidates = eligible.length ? eligible : [detected]
  const medianPeak = minimumPeak(candidates, (item) => item.medianDrawdownPct)
  const tailPeak = minimumPeak(candidates, (item) => item.drawdownP10Pct)
  const breadthPeak = maximumPeak(candidates, (item) => item.breadthDown20Pct * 10_000 + item.breadthDown15Pct * 100 + item.breadthDown10Pct)
  // Canonical peak is deliberately breadth-based; the independent median and
  // tail peaks remain first-class outputs and are never hidden behind a score.
  return {
    startedAt: onsetDiagnostic.barOpenAt, eventOnsetAt: onsetDiagnostic.barOpenAt, eventDetectedAt: detected.knownAt,
    stressPeakAt: breadthPeak.knownAt,
    medianStressPeak: { at: medianPeak.knownAt, value: medianPeak.medianDrawdownPct },
    tailStressPeak: { at: tailPeak.knownAt, value: tailPeak.drawdownP10Pct },
    breadthStressPeak: { at: breadthPeak.knownAt, value: breadthPeak.breadthDown20Pct },
    endedAt: recoveredIndex === null ? null : diagnostics[recoveredIndex].knownAt,
    recoveredAt: recoveredIndex === null ? null : diagnostics[recoveredIndex].knownAt,
    startDiagnostic: detected, peakDiagnostic: breadthPeak, manual,
  }
}

export function detectEventEpisodes(
  diagnostics: MarketStressDiagnostic[], exitConfirmBars: number, onset: EventOnsetConfig = DEFAULT_ONSET, cooldownBars = 0,
): EventEpisode[] {
  const episodes: EventEpisode[] = []
  let detectedIndex: number | null = null
  let lastStressIndex = -1
  let inactiveRun = 0
  let cooldownRemaining = 0
  for (let index = 0; index < diagnostics.length; index += 1) {
    const diagnostic = diagnostics[index]
    if (index > 0 && diagnostic.barOpenAt !== diagnostics[index - 1].barCloseAt + 1) inactiveRun = 0
    if (!diagnostic.sufficientCoverage) { inactiveRun = 0; continue }
    if (detectedIndex === null) {
      if (cooldownRemaining > 0) { cooldownRemaining -= 1; continue }
      if (diagnostic.stressActive) { detectedIndex = index; lastStressIndex = index; inactiveRun = 0 }
      continue
    }
    if (diagnostic.stressActive) { lastStressIndex = index; inactiveRun = 0 }
    else inactiveRun += 1
    if (inactiveRun >= exitConfirmBars) {
      const recoveredIndex = index - exitConfirmBars + 1
      episodes.push(buildEpisode(diagnostics, detectedIndex, lastStressIndex, recoveredIndex, onset, false))
      detectedIndex = null; lastStressIndex = -1; inactiveRun = 0; cooldownRemaining = cooldownBars
    }
  }
  if (detectedIndex !== null) episodes.push(buildEpisode(diagnostics, detectedIndex, Math.max(detectedIndex, lastStressIndex), null, onset, false))
  return episodes
}

/** Bars absent from the history between two consecutive diagnostics. */
const absentBars = (previous: MarketStressDiagnostic, next: MarketStressDiagnostic) =>
  Math.max(0, Math.round((next.barOpenAt - previous.barCloseAt - 1) / (next.barCloseAt + 1 - next.barOpenAt)))

/**
 * Describe stress inside each cooldown without feeding it back into detection.
 * Pass the diagnostics and settings that produced the episodes. A wave ends on
 * the detector's own exit rule, so a brief pause does not split it in two.
 */
export function recordCooldownStress(
  diagnostics: MarketStressDiagnostic[], episodes: EventEpisode[], exitConfirmBars: number, cooldownBars: number,
): CooldownStressRecord[] {
  const indexByKnownAt = new Map(diagnostics.map((item, index) => [item.knownAt, index]))
  return episodes.map((episode) => {
    if (episode.recoveredAt === null) {
      return { eventDetectedAt: episode.eventDetectedAt, status: 'NOT_STARTED', startedAt: null, endedAt: null, observedBars: 0, unobservedBars: 0, waves: [] }
    }
    const recoveredIndex = indexByKnownAt.get(episode.recoveredAt)
    if (recoveredIndex === undefined) throw new Error('Cooldown stress requires the diagnostics that produced the episodes')
    const confirmedIndex = recoveredIndex + exitConfirmBars - 1
    const waves: CooldownStressWave[] = []
    let observedBars = 0, unobservedBars = 0, inactiveRun = 0
    let lastIndex = confirmedIndex, firstStressIndex = -1, lastStressIndex = -1
    const closeWave = (endedBy: CooldownStressWave['endedBy'], clearedAt: number | null) => {
      const bars = diagnostics.slice(firstStressIndex, lastStressIndex + 1)
      const observed = bars.filter((item) => item.sufficientCoverage)
      const first = bars[0], last = bars.at(-1)!
      const medianPeak = minimumPeak(observed, (item) => item.medianDrawdownPct)
      const tailPeak = minimumPeak(observed, (item) => item.drawdownP10Pct)
      const breadthPeak = maximumPeak(observed, (item) => item.breadthDown20Pct * 10_000 + item.breadthDown15Pct * 100 + item.breadthDown10Pct)
      waves.push({
        startedAt: first.knownAt, lastStressAt: last.knownAt, clearedAt, endedBy,
        stressBars: bars.filter((item) => item.stressActive).length,
        unobservedBars: bars.reduce((sum, item, index) => sum + (index ? absentBars(bars[index - 1], item) : 0) + (item.sufficientCoverage ? 0 : 1), 0),
        durationHours: (last.barCloseAt + 1 - first.barOpenAt) / 3_600_000,
        medianStressPeak: { at: medianPeak.knownAt, value: medianPeak.medianDrawdownPct },
        tailStressPeak: { at: tailPeak.knownAt, value: tailPeak.drawdownP10Pct },
        breadthStressPeak: { at: breadthPeak.knownAt, value: breadthPeak.breadthDown20Pct },
        deeperThanEvent: medianPeak.medianDrawdownPct < episode.medianStressPeak.value,
      })
      firstStressIndex = -1
    }
    // As in detection, only adequately covered bars consume the cooldown.
    for (let index = confirmedIndex + 1; index < diagnostics.length && observedBars < cooldownBars; index += 1) {
      const diagnostic = diagnostics[index]
      const absent = absentBars(diagnostics[index - 1], diagnostic)
      lastIndex = index
      unobservedBars += absent
      if (absent) inactiveRun = 0
      if (!diagnostic.sufficientCoverage) { unobservedBars += 1; inactiveRun = 0; continue }
      observedBars += 1
      if (diagnostic.stressActive) {
        if (firstStressIndex < 0) firstStressIndex = index
        lastStressIndex = index
        inactiveRun = 0
      } else if (firstStressIndex >= 0 && ++inactiveRun >= exitConfirmBars) {
        closeWave('CLEARED', diagnostics[index - exitConfirmBars + 1].knownAt)
      }
    }
    const complete = !(observedBars < cooldownBars)
    if (firstStressIndex >= 0) closeWave(complete ? 'COOLDOWN_END' : 'HISTORY_END', null)
    return {
      eventDetectedAt: episode.eventDetectedAt, status: complete ? 'COMPLETE' : 'INCOMPLETE',
      startedAt: diagnostics[confirmedIndex].knownAt, endedAt: complete ? diagnostics[lastIndex].knownAt : null,
      observedBars, unobservedBars, waves,
    }
  })
}

const align = (timestamp: number, intervalMs: number) => Math.floor(timestamp / intervalMs) * intervalMs

export function detectEvent(series: Map<string, MarketCandle[]>, options: DetectEventOptions): { event: EventEpisode | null; diagnostics: MarketStressDiagnostic[]; episodes: EventEpisode[] } {
  const diagnostics = marketStressDiagnostics(series, options.windowBars, options.stress, options.minCoveragePct, options.totalSymbols, options.intervalMs)
  const episodes = detectEventEpisodes(diagnostics, options.exitConfirmBars, options.onset, options.cooldownBars)
  if (options.manualStartAt === null) return { event: episodes.at(-1) ?? null, diagnostics, episodes }
  const onsetOpenAt = align(options.manualStartAt, options.intervalMs)
  const detectedIndex = diagnostics.findIndex((diagnostic) => diagnostic.barOpenAt >= onsetOpenAt)
  if (detectedIndex < 0) return { event: null, diagnostics, episodes }
  const subsequent = detectEventEpisodes(diagnostics.slice(detectedIndex), options.exitConfirmBars, options.onset, options.cooldownBars)[0]
  if (subsequent) return {
    event: { ...subsequent, startedAt: onsetOpenAt, eventOnsetAt: onsetOpenAt, stressPeakAt: options.manualStressPeakAt ?? subsequent.stressPeakAt, manual: true }, diagnostics, episodes,
  }
  const one = buildEpisode(diagnostics, detectedIndex, diagnostics.length - 1, null, options.onset, true)
  return { event: { ...one, startedAt: onsetOpenAt, eventOnsetAt: onsetOpenAt, stressPeakAt: options.manualStressPeakAt ?? one.stressPeakAt }, diagnostics, episodes }
}

export function worstMedianDrawdown(diagnostics: MarketStressDiagnostic[]): { at: number; medianDrawdownPct: number } | null {
  if (!diagnostics.length) return null
  const worst = diagnostics.reduce((best, diagnostic) => diagnostic.medianDrawdownPct < best.medianDrawdownPct ? diagnostic : best)
  return { at: worst.knownAt, medianDrawdownPct: worst.medianDrawdownPct }
}

export function medianDrawdownAt(series: Map<string, MarketCandle[]>, timestamp: number, windowBars: number): number {
  return median(drawdownsAt(series, timestamp, windowBars, 15 * 60_000).values)
}
