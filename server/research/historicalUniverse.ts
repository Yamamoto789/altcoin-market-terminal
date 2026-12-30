import { fillHistory, type ReplayEngine } from './replayEngine.ts'
import type { BinanceSymbol, MarketCandle } from '../binance/types.ts'
import { isAltcoin } from '../binance/universe.ts'
import type { EventStressConfig } from '../config/model.ts'
import { stressDiagnosticFromValues, type MarketStressDiagnostic } from '../domain/eventDetector.ts'
import { median } from '../domain/statistics.ts'

export interface HistoricalUniverseConfig {
  universeSize: number | null
  liquidityLookbackDays: number
  preCrashLookbackHours: number
  emaWarmupBars: number
  intervalMs: number
}

export type UniverseTimingMode = 'PRE_ONSET' | 'PRE_DETECTION'

export function universeKnownAt(
  mode: UniverseTimingMode, event: { eventOnsetAt: number; eventDetectedAt: number },
): number {
  return (mode === 'PRE_ONSET' ? event.eventOnsetAt : event.eventDetectedAt) - 1
}

export interface UniverseByEventRow extends Record<string, unknown> {
  eventId: string
  symbol: string
  included: boolean
  universeKnownAt: number
  historicalLiquidity: number | null
  liquidityRank: number | null
  listingHistoryAvailable: boolean
  exclusionReason: string | null
}

// Current trading status would introduce survivorship bias for archive instruments.
export function isResearchInstrument(instrument: BinanceSymbol): boolean {
  return instrument.contractType === 'PERPETUAL' && instrument.quoteAsset === 'USDT'
    && isAltcoin(instrument)
}

const barsPerDay = (intervalMs: number) => Math.round(86_400_000 / intervalMs)

function trailingIndex(candles: MarketCandle[], knownAt: number): number {
  let low = 0, high = candles.length - 1, answer = -1
  while (low <= high) {
    const middle = Math.floor((low + high) / 2)
    if (candles[middle].closeTime <= knownAt) { answer = middle; low = middle + 1 } else high = middle - 1
  }
  return answer
}

function validLiquidityBar(candle: MarketCandle, intervalMs: number): boolean {
  return candle.closeTime === candle.t + intervalMs - 1 && Number.isFinite(candle.quoteVolume) && candle.quoteVolume >= 0
}

function continuous(candles: MarketCandle[], from: number, to: number, intervalMs: number): boolean {
  for (let index = from; index <= to; index += 1) {
    if (!validLiquidityBar(candles[index], intervalMs)) return false
    if (index > from && candles[index].t - candles[index - 1].t !== intervalMs) return false
  }
  return true
}

export function historicalLiquidity(
  candles: MarketCandle[] | undefined, knownAt: number, config: HistoricalUniverseConfig,
): { value: number | null; listingHistoryAvailable: boolean; reason: string | null } {
  if (!candles?.length) return { value: null, listingHistoryAvailable: false, reason: 'NO_HISTORY' }
  const end = trailingIndex(candles, knownAt)
  if (end < 0) return { value: null, listingHistoryAvailable: false, reason: 'LISTED_AFTER_EVENT' }
  if (knownAt - candles[end].closeTime >= config.intervalMs) return { value: null, listingHistoryAvailable: false, reason: 'NOT_TRADING_AT_EVENT' }
  const liquidityBars = config.liquidityLookbackDays * barsPerDay(config.intervalMs)
  const requiredBars = Math.max(liquidityBars, config.emaWarmupBars, Math.ceil(config.preCrashLookbackHours * 3_600_000 / config.intervalMs))
  const from = end - requiredBars + 1
  if (from < 0) return { value: null, listingHistoryAvailable: false, reason: 'INSUFFICIENT_PRE_EVENT_BARS' }
  if (!continuous(candles, from, end, config.intervalMs)) return { value: null, listingHistoryAvailable: true, reason: 'PRE_EVENT_GAP' }
  const dayBars = barsPerDay(config.intervalMs)
  const liquidityStart = end - liquidityBars + 1
  const daily = Array.from({ length: config.liquidityLookbackDays }, (_, day) => {
    const start = liquidityStart + day * dayBars
    return candles.slice(start, start + dayBars).reduce((sum, candle) => sum + candle.quoteVolume, 0)
  })
  const value = median(daily)
  return Number.isFinite(value) && value > 0
    ? { value, listingHistoryAvailable: true, reason: null }
    : { value: null, listingHistoryAvailable: true, reason: 'LIQUIDITY_UNAVAILABLE' }
}

export function buildHistoricalUniverse(input: {
  eventId: string; knownAt: number; instruments: BinanceSymbol[]; candles: Map<string, MarketCandle[]>; config: HistoricalUniverseConfig
}): { selected: BinanceSymbol[]; rows: UniverseByEventRow[] } {
  const candidates = input.instruments.filter(isResearchInstrument).map((instrument) => ({ instrument, liquidity: historicalLiquidity(input.candles.get(instrument.symbol), input.knownAt, input.config) }))
  const eligible = candidates.filter((item) => item.liquidity.value !== null)
    .sort((a, b) => b.liquidity.value! - a.liquidity.value! || a.instrument.symbol.localeCompare(b.instrument.symbol))
  const limit = input.config.universeSize ?? eligible.length
  const ranks = new Map(eligible.map((item, index) => [item.instrument.symbol, index + 1]))
  const included = new Set(eligible.slice(0, limit).map((item) => item.instrument.symbol))
  const rows = candidates.map((item): UniverseByEventRow => ({
    eventId: input.eventId, universeKnownAt: input.knownAt, symbol: item.instrument.symbol, included: included.has(item.instrument.symbol),
    historicalLiquidity: item.liquidity.value, liquidityRank: ranks.get(item.instrument.symbol) ?? null,
    listingHistoryAvailable: item.liquidity.listingHistoryAvailable,
    exclusionReason: item.liquidity.reason ?? (included.has(item.instrument.symbol) ? null : 'BELOW_LIQUIDITY_CUTOFF'),
  }))
  return { selected: eligible.slice(0, limit).map((item) => item.instrument), rows }
}

function rollingDrawdowns(candles: MarketCandle[], windowBars: number, intervalMs: number): Map<number, number> {
  const result = new Map<number, number>()
  const deque: number[] = []
  let first = 0, consecutive = 0
  for (let index = 0; index < candles.length; index += 1) {
    const bar = candles[index]
    if (index && bar.t - candles[index - 1].t !== intervalMs) consecutive = 0
    if (bar.closeTime !== bar.t + intervalMs - 1 || !Number.isFinite(bar.h) || !Number.isFinite(bar.c)
      || bar.c <= 0 || bar.h < bar.c) {
      consecutive = 0
      continue
    }
    consecutive += 1
    while (first < deque.length && deque[first] <= index - windowBars) first += 1
    while (deque.length > first && candles[deque.at(-1)!].h <= bar.h) deque.pop()
    deque.push(index)
    if (consecutive < windowBars) continue
    const high = candles[deque[first]].h
    result.set(bar.t, (bar.c - high) / high * 100)
  }
  return result
}

function rollingHistoricalLiquidity(candles: MarketCandle[], config: HistoricalUniverseConfig): Map<number, number> {
  const result = new Map<number, number>()
  const dayBars = barsPerDay(config.intervalMs)
  const liquidityBars = config.liquidityLookbackDays * dayBars
  const requiredBars = Math.max(liquidityBars, config.emaWarmupBars, Math.ceil(config.preCrashLookbackHours * 3_600_000 / config.intervalMs))
  const quotePrefix = [0]
  let consecutive = 0
  for (let end = 0; end < candles.length; end += 1) {
    const bar = candles[end]
    const valid = validLiquidityBar(bar, config.intervalMs)
    quotePrefix.push(quotePrefix[end] + (valid ? bar.quoteVolume : 0))
    if (end && bar.t - candles[end - 1].t !== config.intervalMs) consecutive = 0
    consecutive = valid ? consecutive + 1 : 0
    // Predict the next bar's membership even when that bar never arrives.
    if (consecutive < requiredBars) continue
    const liquidityStart = end - liquidityBars + 1
    const daily = Array.from({ length: config.liquidityLookbackDays }, (_, day) => {
      const start = liquidityStart + day * dayBars, finish = start + dayBars
      return quotePrefix[finish] - quotePrefix[start]
    })
    const value = median(daily)
    if (Number.isFinite(value) && value > 0) result.set(bar.closeTime + 1, value)
  }
  return result
}

export interface HistoricalFeatureSeries {
  instrument: BinanceSymbol
  drawdowns: Map<number, number>
  liquidity: Map<number, number>
}

export interface HistoricalFeatureMatrix {
  intervalMs: number
  liquidityLookbackDays: number
  preCrashLookbackHours: number
  emaWarmupBars: number
  windowBars: number
  series: HistoricalFeatureSeries[]
}

export interface HistoricalUniverseDiagnosticSet {
  diagnostics: MarketStressDiagnostic[]
  /** Ordered, point-in-time selected symbols for deterministic audit/regression. */
  membershipByTimestamp: Map<number, string[]>
}

export function buildHistoricalFeatureMatrix(input: {
  replay?: ReplayEngine; instruments: BinanceSymbol[]; candles: Map<string, MarketCandle[]>; universe: HistoricalUniverseConfig; windowBars: number
}): HistoricalFeatureMatrix {
  const native = input.replay?.engine === 'native'
  const matrix: HistoricalFeatureMatrix = {
    intervalMs: input.universe.intervalMs,
    liquidityLookbackDays: input.universe.liquidityLookbackDays,
    preCrashLookbackHours: input.universe.preCrashLookbackHours,
    emaWarmupBars: input.universe.emaWarmupBars,
    windowBars: input.windowBars,
    series: input.instruments.filter(isResearchInstrument).map((instrument) => {
      const candles = input.candles.get(instrument.symbol) ?? []
      return {
        instrument,
        drawdowns: native ? new Map() : rollingDrawdowns(candles, input.windowBars, input.universe.intervalMs),
        liquidity: native ? new Map() : rollingHistoricalLiquidity(candles, input.universe),
      }
    }),
  }
  if (native) fillHistory(matrix, input.candles, input.replay!)
  return matrix
}

export function historicalMarketStressDiagnosticsForUniverseSizes(input: {
  replay?: ReplayEngine
  matrix: HistoricalFeatureMatrix; from: number; to: number
  universeSizes: ReadonlyArray<{ key: string; size: number | null }>
  stress: EventStressConfig; minCoveragePct: number
}): Map<string, HistoricalUniverseDiagnosticSet> {
  if (!input.universeSizes.length) return new Map()
  const duplicate = input.universeSizes.find((item, index) => input.universeSizes.findIndex((other) => other.key === item.key) !== index)
  if (duplicate) throw new Error(`Duplicate historical universe key: ${duplicate.key}`)
  const result = new Map(input.universeSizes.map((item) => [item.key, {
    diagnostics: [] as MarketStressDiagnostic[], membershipByTimestamp: new Map<number, string[]>(),
  }]))
  const first = Math.ceil(input.from / input.matrix.intervalMs) * input.matrix.intervalMs
  const last = Math.floor(input.to / input.matrix.intervalMs) * input.matrix.intervalMs
  for (let timestamp = first; timestamp <= last; timestamp += input.matrix.intervalMs) {
    // The expensive timestamp x full-symbol cross-section is assembled and
    // sorted once, then exact prefix slices serve every requested universe.
    const candidates = input.matrix.series.flatMap((item) => {
      const drawdown = item.drawdowns.get(timestamp)
      const liquidity = item.liquidity.get(timestamp)
      return liquidity === undefined ? [] : [{ drawdown, liquidity, symbol: item.instrument.symbol }]
    }).sort((a, b) => b.liquidity - a.liquidity || a.symbol.localeCompare(b.symbol))
    for (const universe of input.universeSizes) {
      const selected = candidates.slice(0, universe.size ?? candidates.length)
      const expected = universe.size ?? selected.length
      const set = result.get(universe.key)!
      set.membershipByTimestamp.set(timestamp, selected.map((item) => item.symbol))
      set.diagnostics.push(stressDiagnosticFromValues({
        barOpenAt: timestamp, barCloseAt: timestamp + input.matrix.intervalMs - 1,
        values: selected.flatMap(({ drawdown }) => drawdown !== undefined && Number.isFinite(drawdown) ? [drawdown] : []), totalSymbols: expected,
        stress: input.stress, minCoveragePct: input.minCoveragePct,
      }, input.replay?.math))
    }
  }
  return result
}

/** Slow independent point-in-time selector retained as a regression oracle. */
export function historicalMarketStressDiagnosticsLegacy(input: {
  instruments: BinanceSymbol[]; candles: Map<string, MarketCandle[]>; from: number; to: number
  universe: HistoricalUniverseConfig; windowBars: number; stress: EventStressConfig; minCoveragePct: number
}): MarketStressDiagnostic[] {
  const drawdowns = new Map(input.instruments.filter(isResearchInstrument).map(({ symbol }) => [
    symbol, rollingDrawdowns(input.candles.get(symbol) ?? [], input.windowBars, input.universe.intervalMs),
  ]))
  const diagnostics: MarketStressDiagnostic[] = []
  const first = Math.ceil(input.from / input.universe.intervalMs) * input.universe.intervalMs
  const last = Math.floor(input.to / input.universe.intervalMs) * input.universe.intervalMs
  for (let timestamp = first; timestamp <= last; timestamp += input.universe.intervalMs) {
    const { selected } = buildHistoricalUniverse({
      eventId: 'REFERENCE', knownAt: timestamp - 1, instruments: input.instruments, candles: input.candles, config: input.universe,
    })
    const values = selected.flatMap(({ symbol }) => {
      const value = drawdowns.get(symbol)?.get(timestamp)
      return value !== undefined && Number.isFinite(value) ? [value] : []
    })
    const expected = input.universe.universeSize ?? selected.length
    diagnostics.push(stressDiagnosticFromValues({
      barOpenAt: timestamp, barCloseAt: timestamp + input.universe.intervalMs - 1,
      values, totalSymbols: expected, stress: input.stress, minCoveragePct: input.minCoveragePct,
    }))
  }
  return diagnostics
}

export function historicalMarketStressDiagnostics(input: {
  replay?: ReplayEngine; instruments: BinanceSymbol[]; candles: Map<string, MarketCandle[]>; from: number; to: number
  universe: HistoricalUniverseConfig; windowBars: number; stress: EventStressConfig; minCoveragePct: number
}): MarketStressDiagnostic[] {
  const matrix = buildHistoricalFeatureMatrix(input)
  return historicalMarketStressDiagnosticsForUniverseSizes({
    replay: input.replay, matrix, from: input.from, to: input.to,
    universeSizes: [{ key: 'requested', size: input.universe.universeSize }],
    stress: input.stress, minCoveragePct: input.minCoveragePct,
  }).get('requested')!.diagnostics
}
