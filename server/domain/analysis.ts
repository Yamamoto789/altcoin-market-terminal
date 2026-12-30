import type {
  Candle, ChartMarker, CrashSeverity, RecoveryAsset, RecoveryLevel,
  SymbolDetail, UniverseCoverage, WickSeverity,
} from '../../handoff/types.ts'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../binance/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { sectorFor } from '../config/sectors.ts'
import { findAnchors } from './anchors.ts'
import { typescriptMath, type MarketMath } from '../compute/marketMath.ts'
import { currentEmaState, findEmaInteractions } from './ema.ts'
import { detectEvent, worstMedianDrawdown, type MarketStressDiagnostic } from './eventDetector.ts'
import { pathEfficiency, recoveryMilestones, recoveryRatio, recoveryState } from './recovery.ts'
import { median, rankDescending, robustNormalizer, robustZ } from './statistics.ts'
import { validateCandles } from './validation.ts'

export interface AnalysisInput {
  ranking: BinanceSymbol[]
  candles: Map<string, MarketCandle[]>
  tickers: Map<string, BinanceTicker>
  failures: Map<string, string>
  // Only the live collector supplies a previously published event.
  prior?: {
    id: string; onset: number; detected: number; asOf: number
    detection: MarketStressDiagnostic; peak: MarketStressDiagnostic
  }
}

export interface AnalysisResult {
  eventStart: number
  eventOnsetAt: number
  eventDetectedAt: number
  stressPeakAt: number
  eventStartDiagnostic: MarketStressDiagnostic
  stressPeakDiagnostic: MarketStressDiagnostic
  detectedMedianDrawdownPct: number
  manualEvent: boolean
  assets: RecoveryAsset[]
  details: Map<string, SymbolDetail>
  coverage: UniverseCoverage
}

export class NoActiveEventError extends Error {
  readonly worstCandidate: { at: number; medianDrawdownPct: number } | null
  constructor(worstCandidate: NoActiveEventError['worstCandidate']) {
    super('NO_ACTIVE_EVENT')
    this.worstCandidate = worstCandidate
  }
}

interface Draft {
  instrument: BinanceSymbol
  candles: MarketCandle[]
  e20: (number | null)[]
  e200: (number | null)[]
  asset: RecoveryAsset
  detail: SymbolDetail
}

const severityOf = (drawdownPct: number): CrashSeverity => {
  const depth = Math.abs(drawdownPct)
  if (depth >= 50) return 'EXTREME'
  if (depth >= 30) return 'SEVERE'
  if (depth >= 20) return 'CRASH'
  return 'MILD'
}

const wickSeverityOf = (drawdownPct: number): WickSeverity => severityOf(drawdownPct)

const tickerNumber = (ticker: BinanceTicker | undefined, key: keyof Pick<BinanceTicker, 'lastPrice' | 'priceChangePercent' | 'quoteVolume'>) => {
  const value = Number(ticker?.[key]?.trim() || NaN)
  return Number.isFinite(value) ? value : null
}

export function eventId(startedAt: number, manual: boolean): string {
  const stamp = new Date(startedAt).toISOString().replace(/[-:]/g, '').slice(0, 13)
  return `EVT-${stamp}${manual ? '-M' : '-A'}`
}

// Index each benchmark once. A missing endpoint must remain missing.
function benchmark(candles: MarketCandle[] = []) {
  const prices = new Map(candles.map(({ t, c }) => [t, c]))
  return (from: number, to: number) => {
    const first = prices.get(from), last = prices.get(to)
    return first && last ? (last - first) / first * 100 : null
  }
}

// Compare only peers with prices at both endpoints of this path.
function sectorPaths(drafts: Draft[], interval: number, math: MarketMath) {
  for (const sector of new Set(drafts.map(d => d.asset.sector))) {
    const peers = drafts.filter(d => d.asset.sector === sector)
    const groups = new Map<number, Draft[]>()
    for (const d of peers) {
      d.asset.relative.sectorSize = peers.length
      const from = d.asset.crash.crashLowAt
      const group = groups.get(from) ?? []
      group.push(d)
      groups.set(from, group)
    }
    for (const [from, group] of groups) {
      const aligned = peers.map(d => ({ d, i: (from - d.candles[0].t) / interval }))
        .filter(({ d, i }) => d.candles[i]?.c > 0)
      const end = Math.max(...group.map(d => d.candles.at(-1)!.t))
      for (let t = from; t <= end; t += interval) {
        const offset = (t - from) / interval
        const members: Draft[] = []
        const returns: number[] = []
        for (const { d, i } of aligned) {
          const at = d.candles[i + offset]
          if (!at) continue
          const base = d.candles[i].c
          members.push(d)
          returns.push((at.c - base) / base * 100)
        }
        const medians = math.peerMedians(returns)
        for (const [index, d] of members.entries()) {
          if (d.asset.crash.crashLowAt !== from) continue
          const value = returns[index]
          const peerMedian = Number.isNaN(medians[index]) ? null : medians[index]
          d.detail.relativeStrength.sectorMedian.push(peerMedian === null ? null : 100 + peerMedian)
          if (t === d.candles.at(-1)!.t) d.asset.relative.vsSectorPct = peerMedian === null ? null : value - peerMedian
        }
      }
    }
    const comparable = peers.filter(d => d.asset.relative.vsSectorPct !== null)
    for (const ranked of rankDescending(comparable, d => tieKey(d.asset.relative.vsSectorPct!), d => d.asset.symbol)) {
      ranked.item.asset.relative.sectorRank = ranked.rank
    }
  }
}

// Drop float noise so equal moves at different price scales still tie.
const tieKey = (value: number) => Math.round(value * 1e9) / 1e9 || 0

// Event map input. Every member is read at the same two closes, one hour apart.
// A symbol without both closes stays null and does not affect the median.
function eventMomentum(drafts: Draft[], interval: number) {
  const hour = 3_600_000
  const at = Math.max(...drafts.map(d => d.candles.at(-1)!.t))
  const returns = drafts.map(({ candles }) => {
    const last = candles.at(-1)!, base = candles.at(-1 - hour / interval)
    return last.t === at && base?.t === at - hour && base.c > 0 ? (last.c - base.c) / base.c * 100 : null
  })
  const center = median(returns.filter((value): value is number => value !== null))
  for (const [index, value] of returns.entries()) {
    drafts[index].asset.relative.momentum1hVsEventPct = value === null ? null : tieKey(value - center)
  }
}

function provisionalVolumeZ(candles: MarketCandle[], structuralIndex: number, eventStart: number): number | null {
  const windowLength = candles.length - structuralIndex
  if (windowLength < 1) return null
  const recoveryMean = candles.slice(structuralIndex).reduce((sum, candle) => sum + candle.quoteVolume, 0) / windowLength
  const preEvent = candles.filter((candle) => candle.t < eventStart)
  if (preEvent.length < windowLength * 2) return null
  const baselines: number[] = []
  for (let end = windowLength; end <= preEvent.length; end += 1) {
    const window = preEvent.slice(end - windowLength, end)
    baselines.push(window.reduce((sum, candle) => sum + candle.quoteVolume, 0) / windowLength)
  }
  return robustZ(recoveryMean, baselines)
}

function markersFor(draft: Draft, eventStart: number, milestoneAt: Record<25 | 50 | 80 | 100, number | null>): ChartMarker[] {
  const { asset, candles } = draft
  const markers: ChartMarker[] = [
    { kind: 'FOMO_HIGH', t: asset.crash.fomoHighAt, price: asset.crash.fomoHigh, label: 'FOMO HIGH' },
    { kind: 'WICK_LOW', t: candles.reduce((best, candle) => candle.l < best.l && candle.t >= eventStart ? candle : best, candles.find((candle) => candle.t >= eventStart)!).t, price: asset.crash.wickLow, label: 'WICK LOW' },
    { kind: 'STRUCTURAL_LOW', t: asset.crash.crashLowAt, price: asset.crash.structuralLow, label: 'STRUCTURAL LOW' },
  ]
  const eventCandle = candles.find((candle) => candle.t === eventStart)
  if (eventCandle) markers.push({ kind: 'FLASH_CRASH', t: eventStart, price: eventCandle.c, label: 'FLASH CRASH' })
  for (const level of [25, 50, 80, 100] as const) {
    const at = milestoneAt[level]
    if (at === null) continue
    markers.push({ kind: `T${level}`, t: at, price: asset.crash.structuralLow + (asset.crash.fomoHigh - asset.crash.structuralLow) * level / 100, label: `T${level}` })
  }
  const interactionMarkers: [ChartMarker['kind'], number | null, string][] = [
    ['EMA200_TEST', asset.trend.ema200TestedAt, 'EMA200 TEST'],
    ['EMA200_RECLAIM', asset.trend.ema200ReclaimedAt, 'EMA200 RECLAIM'],
    ['EMA200_REJECTED', asset.trend.ema200RejectedAt, 'EMA200 REJECTED'],
  ]
  for (const [kind, at, label] of interactionMarkers) {
    if (at === null) continue
    const candle = candles.find((candidate) => candidate.t === at)
    if (candle) markers.push({ kind, t: at, price: candle.c, label })
  }
  const newHigh = candles.find((candle) => candle.t > asset.crash.crashLowAt && candle.c > asset.crash.fomoHigh)
  if (newHigh) markers.push({ kind: 'NEW_HIGH', t: newHigh.t, price: newHigh.c, label: 'NEW HIGH' })
  return markers.sort((a, b) => a.t - b.t)
}

function levelsFor(asset: RecoveryAsset): RecoveryLevel[] {
  const level = (pct: number) => asset.crash.structuralLow + (asset.crash.fomoHigh - asset.crash.structuralLow) * pct / 100
  return [
    { pct: 100, kind: 'FOMO_HIGH', price: asset.crash.fomoHigh, reached: asset.recovery.maxRecoveryPct >= 100 },
    { pct: 80, kind: 'RECOVERY', price: level(80), reached: asset.recovery.maxRecoveryPct >= 80 },
    { pct: 50, kind: 'RECOVERY', price: level(50), reached: asset.recovery.maxRecoveryPct >= 50 },
    { pct: 25, kind: 'RECOVERY', price: level(25), reached: asset.recovery.maxRecoveryPct >= 25 },
    { pct: null, kind: 'STRUCTURAL_LOW', price: asset.crash.structuralLow, reached: true },
    { pct: null, kind: 'WICK_LOW', price: asset.crash.wickLow, reached: true },
  ]
}

function groupCoverage(requested: number, excluded: Map<string, string>, computed: number): UniverseCoverage {
  const grouped = new Map<string, string[]>()
  for (const [symbol, reason] of excluded) grouped.set(reason, [...(grouped.get(reason) ?? []), symbol])
  return {
    requested, computed,
    excluded: [...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([reason, symbols]) => ({ reason, count: symbols.length, symbols: symbols.sort() })),
  }
}

// During a bulk snapshot, aggregates only need the raw OHLC rows. Project
// public chart fields one symbol at a time just before serialization.
export function materializeChart(detail: SymbolDetail): void {
  const { crashLowAt, structuralLow, fomoHigh } = detail.asset.crash
  detail.series.candles = detail.series.candles.map(({ t, o, h, l, c, v, takerBuyBase }): Candle => ({ t, o, h, l, c, v, takerBuyBase }))
  detail.recoveryPath = detail.series.candles.filter(candle => candle.t >= crashLowAt).map(candle => ({
    hoursSinceLow: (candle.t - crashLowAt) / 3_600_000,
    recoveryPct: recoveryRatio(candle.c, structuralLow, fomoHigh),
  }))
}

export function analyzeRecoveryUniverse(input: AnalysisInput, config: RecoveryModelConfig, deferCharts = false, math: MarketMath = typescriptMath): AnalysisResult {
  const rankingSeries = new Map(input.ranking.flatMap((instrument) => {
    const candles = input.candles.get(instrument.symbol)
    return candles ? [[instrument.symbol, candles] as const] : []
  }))
  const detection = detectEvent(rankingSeries, {
    windowBars: Math.round(config.eventDrawdownWindowHours * 60 / 15),
    stress: config.eventStress,
    onset: config.eventOnset,
    minCoveragePct: config.eventMinCoveragePct,
    exitConfirmBars: config.eventStressExitBars,
    cooldownBars: config.eventCooldownBars,
    manualStartAt: config.eventStartAt,
    manualStressPeakAt: config.eventStressPeakAt,
    intervalMs: config.intervalMs,
    totalSymbols: input.ranking.length,
  }, math)
  const prior = input.prior
  const candidate = detection.event
  const resume = prior && !candidate?.manual && (!candidate || candidate.eventDetectedAt <= prior.asOf)
  const event = resume ? {
    startedAt: prior.onset, eventOnsetAt: prior.onset, eventDetectedAt: prior.detected, manual: false,
    startDiagnostic: prior.detection,
    peakDiagnostic: candidate?.eventDetectedAt === prior.detected ? candidate.peakDiagnostic : prior.peak,
    stressPeakAt: candidate?.eventDetectedAt === prior.detected ? candidate.stressPeakAt : prior.peak.knownAt,
  } : candidate
  if (!event) {
    const first = Math.min(...[...rankingSeries.values()].flatMap((candles) => candles.slice(0, 1).map((candle) => candle.t)))
    throw new NoActiveEventError(worstMedianDrawdown(detection.diagnostics.filter((diagnostic) =>
      diagnostic.timestamp >= first + config.preCrashLookbackHours * 3_600_000 && diagnostic.sufficientCoverage,
    )))
  }
  const id = resume ? prior.id : eventId(event.startedAt, event.manual)
  const excluded = new Map<string, string>()
  const drafts: Draft[] = []

  for (const instrument of input.ranking) {
    const candles = input.candles.get(instrument.symbol)
    if (!candles) {
      excluded.set(instrument.symbol, 'request failed')
      continue
    }
    const validation = validateCandles(candles, config.intervalMs)
    if (validation) { excluded.set(instrument.symbol, validation); continue }
    if (candles.length < 200) { excluded.set(instrument.symbol, 'insufficient history'); continue }
    const anchors = findAnchors(candles, event.startedAt, config.preCrashLookbackHours, config.structuralLowConfirmBars)
    if (!anchors.ok) { excluded.set(instrument.symbol, anchors.reason); continue }
    const { fomoHigh, fomoHighAt, wickLow, structuralLow, crashLowAt, structuralLowIndex } = anchors.value
    const drawdownPct = ((structuralLow - fomoHigh) / fomoHigh) * 100
    if (structuralLow >= fomoHigh || drawdownPct > -config.minSymbolDrawdownPct) { excluded.set(instrument.symbol, 'drawdown below event threshold'); continue }
    const closes = candles.map((candle) => candle.c)
    const timestamps = candles.map((candle) => candle.t)
    const e20 = math.ema(closes, 20, candles)
    const e200 = math.ema(closes, 200, candles)
    const latestEma20 = e20.at(-1)
    const latestEma200 = e200.at(-1)
    if (latestEma20 === null || latestEma20 === undefined || latestEma200 === null || latestEma200 === undefined) {
      excluded.set(instrument.symbol, 'insufficient history'); continue
    }
    const last = candles.at(-1)!
    const recoveryPct = recoveryRatio(last.c, structuralLow, fomoHigh)
    const recoveryValues = closes.slice(structuralLowIndex).map((close) => recoveryRatio(close, structuralLow, fomoHigh))
    const maxRecoveryPct = Math.max(...recoveryValues)
    const milestones = recoveryMilestones(timestamps, closes, structuralLowIndex, structuralLow, fomoHigh)
    const interactions = findEmaInteractions(timestamps, closes, e200, structuralLowIndex, config.ema200TestTolerancePct, config.ema200RejectionBars)
    const trendState = currentEmaState({ close: last.c, fomoHigh, ema20: latestEma20, ema200: latestEma200, latestRejected: interactions.latestRejected, tolerancePct: config.ema200TestTolerancePct })
    const ticker = input.tickers.get(instrument.symbol)
    const recoveryCandles = candles.slice(structuralLowIndex)
    const totalVolume = recoveryCandles.reduce((sum, candle) => sum + candle.v, 0)
    const totalTakerBuy = recoveryCandles.reduce((sum, candle) => sum + candle.takerBuyBase, 0)
    const wickDrawdownPct = ((wickLow - fomoHigh) / fomoHigh) * 100
    const asset: RecoveryAsset = {
      symbol: instrument.symbol, base: instrument.baseAsset, sector: sectorFor(instrument.baseAsset), eventId: id,
      lastPrice: last.c, change24hPct: tickerNumber(ticker, 'priceChangePercent'), quoteVolume24h: tickerNumber(ticker, 'quoteVolume'), rotationRank: 0,
      crash: {
        fomoHigh, fomoHighAt, wickLow, structuralLow, crashLowAt, drawdownPct, wickDrawdownPct,
        crashZ: 0, severity: severityOf(drawdownPct), wickSeverity: wickSeverityOf(wickDrawdownPct),
        crashDurationHours: (crashLowAt - fomoHighAt) / 3_600_000,
      },
      recovery: {
        recoveryPct, maxRecoveryPct, recoveryPercentile: 0, recoveryRank: 0,
        t25Hours: milestones[25].hours, t50Hours: milestones[50].hours,
        t80Hours: milestones[80].hours, t100Hours: milestones[100].hours,
        pathEfficiency: pathEfficiency(closes, structuralLowIndex), state: recoveryState(last.c, fomoHigh, recoveryPct),
      },
      relative: { vsBtcPct: null, vsEthPct: null, vsSectorPct: null, deleveragingAlphaPct: 0, alphaZ: 0, momentum1hVsEventPct: null, sectorRank: 0, sectorSize: 0 },
      trend: {
        ema20: latestEma20, ema200: latestEma200, aboveEma20: last.c > latestEma20, aboveEma200: last.c > latestEma200,
        state: trendState, ema200TestedAt: interactions.ema200TestedAt, ema200ReclaimedAt: interactions.ema200ReclaimedAt, ema200RejectedAt: interactions.ema200RejectedAt,
      },
      flow: {
        volumeZ: provisionalVolumeZ(candles, structuralLowIndex, event.startedAt),
        takerBuyRatio: totalVolume > 0 ? Math.max(0, Math.min(1, totalTakerBuy / totalVolume)) : null,
        quoteVolume24h: tickerNumber(ticker, 'quoteVolume'), openInterestUsd: null,
      },
      updatedAt: last.closeTime,
    }
    const detail: SymbolDetail = {
      asset,
      series: { symbol: instrument.symbol, interval: config.interval, candles, ema20: e20, ema200: e200, levels: [], markers: [] },
      relativeStrength: { t: [], symbol: [], btc: [], eth: [], sectorMedian: [] }, recoveryPath: [],
    }
    const draft = { instrument, candles, e20, e200, asset, detail }
    detail.series.levels = levelsFor(asset)
    detail.series.markers = markersFor(draft, event.startedAt, { 25: milestones[25].at, 50: milestones[50].at, 80: milestones[80].at, 100: milestones[100].at })
    if (!deferCharts) materializeChart(detail)
    drafts.push(draft)
  }

  const recoveries = drafts.map((draft) => draft.asset.recovery.recoveryPct)
  const drawdowns = drafts.map((draft) => draft.asset.crash.drawdownPct)
  const medianRecovery = median(recoveries)
  for (const ranked of rankDescending(drafts, (draft) => tieKey(draft.asset.recovery.recoveryPct), (draft) => draft.asset.symbol)) {
    ranked.item.asset.recovery.recoveryRank = ranked.rank
    ranked.item.asset.recovery.recoveryPercentile = ranked.percentile
    ranked.item.asset.rotationRank = ranked.order
  }
  const btc = benchmark(input.candles.get('BTCUSDT'))
  const eth = benchmark(input.candles.get('ETHUSDT'))
  const alphaValues = drafts.map((draft) => draft.asset.recovery.recoveryPct - medianRecovery)
  const crashZ = robustNormalizer(drawdowns)
  const alphaZ = robustNormalizer(alphaValues)
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]
    draft.asset.crash.crashZ = crashZ(draft.asset.crash.drawdownPct)
    draft.asset.relative.deleveragingAlphaPct = alphaValues[index]
    draft.asset.relative.alphaZ = alphaZ(alphaValues[index])
    const from = draft.asset.crash.crashLowAt
    const to = draft.candles.at(-1)!.t
    const symbolReturn = ((draft.asset.lastPrice - draft.asset.crash.structuralLow) / draft.asset.crash.structuralLow) * 100
    const btcReturn = btc(from, to), ethReturn = eth(from, to)
    draft.asset.relative.vsBtcPct = btcReturn === null ? null : symbolReturn - btcReturn
    draft.asset.relative.vsEthPct = ethReturn === null ? null : symbolReturn - ethReturn
    const path = draft.detail.relativeStrength
    for (const candle of draft.candles) {
      if (candle.t < from) continue
      const b = btc(from, candle.t), e = eth(from, candle.t)
      path.t.push(candle.t)
      path.symbol.push(candle.c / draft.asset.crash.structuralLow * 100)
      path.btc.push(b === null ? null : 100 + b)
      path.eth.push(e === null ? null : 100 + e)
    }
  }
  sectorPaths(drafts, config.intervalMs, math)
  eventMomentum(drafts, config.intervalMs)

  const assets = drafts.map((draft) => draft.asset).sort((a, b) => a.rotationRank - b.rotationRank)
  return {
    eventStart: event.eventOnsetAt, eventOnsetAt: event.eventOnsetAt, eventDetectedAt: event.eventDetectedAt, stressPeakAt: event.stressPeakAt,
    eventStartDiagnostic: event.startDiagnostic, stressPeakDiagnostic: event.peakDiagnostic,
    detectedMedianDrawdownPct: event.peakDiagnostic.medianDrawdownPct, manualEvent: event.manual,
    assets, details: new Map(drafts.map((draft) => [draft.asset.symbol, draft.detail])),
    coverage: groupCoverage(input.ranking.length, excluded, drafts.length),
  }
}
