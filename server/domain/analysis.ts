import type {
  Candle, ChartMarker, CrashSeverity, RecoveryAsset, RecoveryLevel, Sector,
  SymbolDetail, UniverseCoverage, WickSeverity,
} from '../../handoff/types.ts'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../binance/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { sectorFor } from '../config/sectors.ts'
import { findAnchors } from './anchors.ts'
import { currentEmaState, ema, findEmaInteractions } from './ema.ts'
import { detectEvent, worstMedianDrawdown, type MarketStressDiagnostic } from './eventDetector.ts'
import { pathEfficiency, recoveryMilestones, recoveryRatio, recoveryState } from './recovery.ts'
import { median, rankDescending, robustZ } from './statistics.ts'
import { validateCandles } from './validation.ts'

export interface AnalysisInput {
  ranking: BinanceSymbol[]
  candles: Map<string, MarketCandle[]>
  tickers: Map<string, BinanceTicker>
  failures: Map<string, string>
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
  constructor(public worstCandidate: { at: number; medianDrawdownPct: number } | null) {
    super('NO_ACTIVE_EVENT')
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
  const value = Number(ticker?.[key] ?? 0)
  return Number.isFinite(value) ? value : 0
}

function eventId(startedAt: number, manual: boolean): string {
  const stamp = new Date(startedAt).toISOString().replace(/[-:]/g, '').slice(0, 13)
  return `EVT-${stamp}${manual ? '-M' : '-A'}`
}

function alignedReturn(candles: MarketCandle[] | undefined, from: number, to: number): number | null {
  if (!candles) return null
  const first = candles.find((candle) => candle.t === from)
  const last = candles.find((candle) => candle.t === to)
  return first && last && first.c > 0 ? ((last.c - first.c) / first.c) * 100 : null
}

function provisionalVolumeZ(candles: MarketCandle[], structuralIndex: number, eventStart: number): number {
  const windowLength = candles.length - structuralIndex
  if (windowLength < 1) return 0
  const recoveryMean = candles.slice(structuralIndex).reduce((sum, candle) => sum + candle.quoteVolume, 0) / windowLength
  const preEvent = candles.filter((candle) => candle.t < eventStart)
  if (preEvent.length < windowLength * 2) return 0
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

export function analyzeRecoveryUniverse(input: AnalysisInput, config: RecoveryModelConfig): AnalysisResult {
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
  })
  const event = detection.event
  if (!event) {
    const first = Math.min(...[...rankingSeries.values()].flatMap((candles) => candles.slice(0, 1).map((candle) => candle.t)))
    throw new NoActiveEventError(worstMedianDrawdown(detection.diagnostics.filter((diagnostic) =>
      diagnostic.timestamp >= first + config.preCrashLookbackHours * 3_600_000 && diagnostic.sufficientCoverage,
    )))
  }
  const id = eventId(event.startedAt, event.manual)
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
    if (Math.abs(drawdownPct) < config.minSymbolDrawdownPct) { excluded.set(instrument.symbol, 'drawdown below event threshold'); continue }
    const closes = candles.map((candle) => candle.c)
    const timestamps = candles.map((candle) => candle.t)
    const e20 = ema(closes, 20)
    const e200 = ema(closes, 200)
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
      relative: { vsBtcPct: 0, vsEthPct: 0, vsSectorPct: 0, deleveragingAlphaPct: 0, alphaZ: 0, sectorRank: 0, sectorSize: 0 },
      trend: {
        ema20: latestEma20, ema200: latestEma200, aboveEma20: last.c > latestEma20, aboveEma200: last.c > latestEma200,
        state: trendState, ema200TestedAt: interactions.ema200TestedAt, ema200ReclaimedAt: interactions.ema200ReclaimedAt, ema200RejectedAt: interactions.ema200RejectedAt,
      },
      flow: {
        volumeZ: provisionalVolumeZ(candles, structuralLowIndex, event.startedAt),
        takerBuyRatio: totalVolume > 0 ? Math.max(0, Math.min(1, totalTakerBuy / totalVolume)) : 0,
        quoteVolume24h: tickerNumber(ticker, 'quoteVolume'), openInterestUsd: null,
      },
      updatedAt: last.closeTime,
    }
    const detail: SymbolDetail = {
      asset,
      series: { symbol: instrument.symbol, interval: config.interval, candles: candles.map(({ t, o, h, l, c, v, takerBuyBase }): Candle => ({ t, o, h, l, c, v, takerBuyBase })), ema20: e20, ema200: e200, levels: [], markers: [] },
      relativeStrength: { t: [], symbol: [], btc: [], eth: [], sectorMedian: [] }, recoveryPath: [],
    }
    const draft = { instrument, candles, e20, e200, asset, detail }
    detail.series.levels = levelsFor(asset)
    detail.series.markers = markersFor(draft, event.startedAt, { 25: milestones[25].at, 50: milestones[50].at, 80: milestones[80].at, 100: milestones[100].at })
    detail.recoveryPath = recoveryCandles.map((candle) => ({ hoursSinceLow: (candle.t - crashLowAt) / 3_600_000, recoveryPct: recoveryRatio(candle.c, structuralLow, fomoHigh) }))
    drafts.push(draft)
  }

  const recoveries = drafts.map((draft) => draft.asset.recovery.recoveryPct)
  const drawdowns = drafts.map((draft) => draft.asset.crash.drawdownPct)
  const medianRecovery = median(recoveries)
  for (const ranked of rankDescending(drafts, (draft) => draft.asset.recovery.recoveryPct, (draft) => draft.asset.symbol)) {
    ranked.item.asset.recovery.recoveryRank = ranked.rank
    ranked.item.asset.recovery.recoveryPercentile = ranked.percentile
    ranked.item.asset.rotationRank = ranked.rank
  }
  const alphaValues = drafts.map((draft) => draft.asset.recovery.recoveryPct - medianRecovery)
  for (let index = 0; index < drafts.length; index += 1) {
    const draft = drafts[index]
    draft.asset.crash.crashZ = robustZ(draft.asset.crash.drawdownPct, drawdowns)
    draft.asset.relative.deleveragingAlphaPct = alphaValues[index]
    draft.asset.relative.alphaZ = robustZ(alphaValues[index], alphaValues)
    const from = draft.asset.crash.crashLowAt
    const to = draft.candles.at(-1)!.t
    const symbolReturn = ((draft.asset.lastPrice - draft.asset.crash.structuralLow) / draft.asset.crash.structuralLow) * 100
    const btcReturn = alignedReturn(input.candles.get('BTCUSDT'), from, to)
    const ethReturn = alignedReturn(input.candles.get('ETHUSDT'), from, to)
    draft.asset.relative.vsBtcPct = btcReturn === null ? 0 : symbolReturn - btcReturn
    draft.asset.relative.vsEthPct = ethReturn === null ? 0 : symbolReturn - ethReturn
    const peers = drafts.filter((peer) => peer !== draft && peer.asset.sector === draft.asset.sector)
    const peerReturns = peers.flatMap((peer) => {
      const value = alignedReturn(peer.candles, from, to)
      return value === null ? [] : [value]
    })
    draft.asset.relative.sectorSize = peers.length + 1
    draft.asset.relative.vsSectorPct = peerReturns.length >= 2 ? symbolReturn - median(peerReturns) : 0
  }

  for (const sector of ['L1', 'L2', 'Meme', 'DeFi', 'AI', 'Gaming', 'Other'] as Sector[]) {
    const members = drafts.filter((draft) => draft.asset.sector === sector)
    for (const ranked of rankDescending(members, (draft) => draft.asset.relative.vsSectorPct, (draft) => draft.asset.symbol)) ranked.item.asset.relative.sectorRank = ranked.rank
  }

  for (const draft of drafts) {
    const fromIndex = draft.candles.findIndex((candle) => candle.t === draft.asset.crash.crashLowAt)
    const timeline = draft.candles.slice(fromIndex)
    const base = draft.asset.crash.structuralLow
    const peers = drafts.filter((peer) => peer !== draft && peer.asset.sector === draft.asset.sector)
    draft.detail.relativeStrength.t = timeline.map((candle) => candle.t)
    draft.detail.relativeStrength.symbol = timeline.map((candle) => candle.c / base * 100)
    draft.detail.relativeStrength.btc = timeline.map((candle) => {
      const value = alignedReturn(input.candles.get('BTCUSDT'), draft.asset.crash.crashLowAt, candle.t)
      return value === null ? 100 : 100 + value
    })
    draft.detail.relativeStrength.eth = timeline.map((candle) => {
      const value = alignedReturn(input.candles.get('ETHUSDT'), draft.asset.crash.crashLowAt, candle.t)
      return value === null ? 100 : 100 + value
    })
    draft.detail.relativeStrength.sectorMedian = timeline.map((candle) => {
      const values = peers.flatMap((peer) => {
        const value = alignedReturn(peer.candles, draft.asset.crash.crashLowAt, candle.t)
        return value === null ? [] : [100 + value]
      })
      return values.length >= 2 ? median(values) : 100
    })
  }

  const assets = drafts.map((draft) => draft.asset).sort((a, b) => a.rotationRank - b.rotationRank)
  return {
    eventStart: event.eventOnsetAt, eventOnsetAt: event.eventOnsetAt, eventDetectedAt: event.eventDetectedAt, stressPeakAt: event.stressPeakAt,
    eventStartDiagnostic: event.startDiagnostic, stressPeakDiagnostic: event.peakDiagnostic,
    detectedMedianDrawdownPct: event.peakDiagnostic.medianDrawdownPct, manualEvent: event.manual,
    assets, details: new Map(drafts.map((draft) => [draft.asset.symbol, draft.detail])),
    coverage: groupCoverage(input.ranking.length, excluded, drafts.length),
  }
}
