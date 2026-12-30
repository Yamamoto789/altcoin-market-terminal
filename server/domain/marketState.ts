import { marketRegime } from './marketRegime.ts'
import type { UniverseCoverage } from '../../handoff/types.ts'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../binance/types.ts'
import type { RecoveryModelConfig } from '../config/model.ts'
import { typescriptMath, type MarketMath } from '../compute/marketMath.ts'
import { marketStressDiagnostics, type MarketStressDiagnostic } from './eventDetector.ts'
import { median, percentile } from './statistics.ts'
import { validClosedSeries } from './marketStructure.ts'

export interface NullableDistribution {
  median: number | null
  p25: number | null
  p10: number | null
}

export interface AlwaysOnSymbolState {
  symbol: string
  base: string
  lastClose: number
  lastClosedAt: number
  returnsPct: { m15: number | null; h1: number | null; h6: number | null; h24: number | null }
  drawdown6hPct: number | null
  ema20: number | null
  ema200: number | null
  aboveEma20: boolean | null
  aboveEma200: boolean | null
  ema20AboveEma200: boolean | null
  distanceFromEma20Pct: number | null
  distanceFromEma200Pct: number | null
  quoteVolume24h: number | null
  closedCandleQuoteVolume24h: number | null
  takerBuyQuote24h: number | null
  takerBuyBase24h: number | null
  takerSellBase24h: number | null
  takerBuyRatio24h: number | null
  takerImbalance24h: number | null
  dataQuality: {
    closedCandles: true
    candleCount: number
    ema20Available: boolean
    ema200Available: boolean
    tickerAvailable: boolean
    missing: string[]
  }
}

export interface AlwaysOnMarketSnapshot {
  computedAt: number
  coverage: UniverseCoverage
  status: {
    regimeV2: ReturnType<typeof marketRegime>
    universeSize: number
    computedSymbols: number
    coveragePct: number
    returnsPct: {
      m15: NullableDistribution
      h1: NullableDistribution
      h6: NullableDistribution
      h24: NullableDistribution
    }
    drawdown6hPct: NullableDistribution
    ema: {
      coverage: number
      aboveEma20Pct: number | null
      aboveEma200Pct: number | null
      ema20AboveEma200Pct: number | null
      medianDistanceFromEma20Pct: number | null
      medianDistanceFromEma200Pct: number | null
    }
    volume: {
      tickerCoverage: number
      aggregateQuoteVolume24h: number | null
      medianQuoteVolume24h: number | null
      aggregateClosedCandleQuoteVolume24h: number | null
    }
    takerFlow: {
      coverage: number
      aggregateTakerBuyQuote24h: number | null
      aggregateTakerSellQuote24h: number | null
      aggregateTakerBuyBase24h: null
      aggregateTakerSellBase24h: null
      aggregateTakerBuyRatio24h: number | null
      aggregateTakerImbalance24h: number | null
    }
    stress: {
      status: 'ACTIVE' | 'INACTIVE' | 'UNAVAILABLE'
      conditionCount: number | null
      minimumConditions: number
      candidate: MarketStressDiagnostic | null
    }
  }
  breadth: {
    belowReturnThresholds: { thresholdPct: number; count: number; pct: number | null; universeSize: number }[]
    belowDrawdownThresholds: { thresholdPct: number; count: number; pct: number | null; universeSize: number }[]
    aboveEma20: { count: number; universeSize: number; pct: number | null }
    aboveEma200: { count: number; universeSize: number; pct: number | null }
    ema20AboveEma200: { count: number; universeSize: number; pct: number | null }
  }
  symbols: AlwaysOnSymbolState[]
  stress: {
    current: MarketStressDiagnostic | null
    recent: MarketStressDiagnostic[]
    thresholds: RecoveryModelConfig['eventStress']
    minimumCoveragePct: number
  }
}

export interface AlwaysOnMarketInput {
  ranking: BinanceSymbol[]
  candles: Map<string, MarketCandle[]>
  tickers: Map<string, BinanceTicker>
  failures: Map<string, string>
}

const finite = (values: (number | null)[]) => values.filter((value): value is number => value !== null && Number.isFinite(value))

function distribution(values: (number | null)[]): NullableDistribution {
  const available = finite(values)
  return available.length
    ? { median: median(available), p25: percentile(available, 0.25), p10: percentile(available, 0.10) }
    : { median: null, p25: null, p10: null }
}

function returnAt(candles: MarketCandle[], bars: number): number | null {
  if (candles.length <= bars) return null
  const current = candles.at(-1)!.c
  const previous = candles[candles.length - 1 - bars].c
  return previous > 0 ? (current - previous) / previous * 100 : null
}

function ratio(value: number, total: number): number | null {
  return total > 0 ? value / total : null
}

function countMetric(states: AlwaysOnSymbolState[], predicate: (state: AlwaysOnSymbolState) => boolean | null, universeSize = states.length) {
  const eligible = states.filter((state) => predicate(state) !== null)
  const count = eligible.filter((state) => predicate(state) === true).length
  return { count, universeSize: eligible.length, pct: eligible.length ? count / eligible.length * 100 : null, totalUniverseSize: universeSize }
}

function symbolState(instrument: BinanceSymbol, candles: MarketCandle[], ticker: BinanceTicker | undefined, math: MarketMath): AlwaysOnSymbolState {
  const latest = candles.at(-1)!
  const closes = candles.map(candle => candle.c)
  const e20 = math.ema(closes, 20, candles).at(-1) ?? null
  const e200 = math.ema(closes, 200, candles).at(-1) ?? null
  const last24h = candles.length >= 96 ? candles.slice(-96) : []
  const quoteBuy = last24h.length && last24h.every((bar) => typeof bar.takerBuyQuote === 'number'
    && bar.takerBuyQuote >= 0 && bar.takerBuyQuote <= bar.quoteVolume)
    ? last24h.reduce((sum, bar) => sum + bar.takerBuyQuote!, 0) : null
  const closedQuoteVolume = last24h.length ? last24h.reduce((sum, candle) => sum + candle.quoteVolume, 0) : null
  const takerBuy = last24h.length ? last24h.reduce((sum, candle) => sum + candle.takerBuyBase, 0) : null
  const totalBase = last24h.length ? last24h.reduce((sum, candle) => sum + candle.v, 0) : null
  const takerSell = takerBuy !== null && totalBase !== null ? Math.max(0, totalBase - takerBuy) : null
  const takerBuyRatio = takerBuy !== null && totalBase !== null ? ratio(takerBuy, totalBase) : null
  const window = candles.slice(-Math.round(6 * 60 / 15))
  const high = window.length === 24 ? Math.max(...window.map((candle) => candle.h)) : null
  const tickerVolume = typeof ticker?.quoteVolume === 'string' && ticker.quoteVolume.trim() && Number(ticker.quoteVolume) >= 0
    ? Number(ticker.quoteVolume) : NaN
  const missing: string[] = []
  if (!last24h.length) missing.push('CANDLES_24H')
  if (high === null) missing.push('DRAWDOWN_6H')
  if (quoteBuy === null) missing.push('TAKER_QUOTE_24H')
  if (e20 === null) missing.push('EMA20')
  if (e200 === null) missing.push('EMA200')
  if (!Number.isFinite(tickerVolume)) missing.push('TICKER_24H_VOLUME')
  return {
    symbol: instrument.symbol, base: instrument.baseAsset, lastClose: latest.c, lastClosedAt: latest.closeTime,
    returnsPct: { m15: returnAt(candles, 1), h1: returnAt(candles, 4), h6: returnAt(candles, 24), h24: returnAt(candles, 96) },
    drawdown6hPct: high !== null && high > 0 ? (latest.c - high) / high * 100 : null,
    ema20: e20, ema200: e200, aboveEma20: e20 === null ? null : latest.c > e20,
    aboveEma200: e200 === null ? null : latest.c > e200,
    ema20AboveEma200: e20 === null || e200 === null ? null : e20 > e200,
    distanceFromEma20Pct: e20 === null || e20 === 0 ? null : (latest.c - e20) / e20 * 100,
    distanceFromEma200Pct: e200 === null || e200 === 0 ? null : (latest.c - e200) / e200 * 100,
    quoteVolume24h: Number.isFinite(tickerVolume) ? tickerVolume : null,
    closedCandleQuoteVolume24h: closedQuoteVolume, takerBuyQuote24h: quoteBuy, takerBuyBase24h: takerBuy, takerSellBase24h: takerSell,
    takerBuyRatio24h: takerBuyRatio,
    takerImbalance24h: takerBuyRatio === null ? null : takerBuyRatio * 2 - 1,
    dataQuality: {
      closedCandles: true, candleCount: candles.length, ema20Available: e20 !== null,
      ema200Available: e200 !== null, tickerAvailable: Number.isFinite(tickerVolume), missing,
    },
  }
}

function coverageFor(input: AlwaysOnMarketInput, states: AlwaysOnSymbolState[]): UniverseCoverage {
  const exclusions = new Map<string, string[]>()
  const computed = new Set(states.map((state) => state.symbol))
  for (const instrument of input.ranking) {
    if (computed.has(instrument.symbol)) continue
    const reason = input.failures.get(instrument.symbol) ?? 'no closed candles'
    exclusions.set(reason, [...(exclusions.get(reason) ?? []), instrument.symbol])
  }
  return {
    requested: input.ranking.length, computed: states.length,
    excluded: [...exclusions].sort(([a], [b]) => a.localeCompare(b)).map(([reason, symbols]) => ({ reason, count: symbols.length, symbols: symbols.sort() })),
  }
}

export function buildAlwaysOnMarketSnapshot(input: AlwaysOnMarketInput, config: RecoveryModelConfig, math: MarketMath = typescriptMath): AlwaysOnMarketSnapshot {
  const usableSeries = new Map<string, MarketCandle[]>()
  const states: AlwaysOnSymbolState[] = []
  for (const instrument of input.ranking) {
    const candles = input.candles.get(instrument.symbol)
    if (!candles?.length || !validClosedSeries(candles, config.intervalMs)) continue
    usableSeries.set(instrument.symbol, candles)
    states.push(symbolState(instrument, candles, input.tickers.get(instrument.symbol), math))
  }
  states.sort((a, b) => a.symbol.localeCompare(b.symbol))
  const coverage = coverageFor(input, states)
  const diagnostics = marketStressDiagnostics(
    usableSeries, Math.round(config.eventDrawdownWindowHours * 60 / 15), config.eventStress,
    config.eventMinCoveragePct, input.ranking.length, config.intervalMs, math,
  )
  const computedAt = states.length ? Math.max(...states.map((state) => state.lastClosedAt)) : 0
  const latestStress = diagnostics.at(-1)?.knownAt === computedAt ? diagnostics.at(-1)! : null
  const btc = input.candles.get('BTCUSDT')
  const regimeV2 = marketRegime(usableSeries, input.ranking, btc && validClosedSeries(btc, config.intervalMs) ? btc : undefined, computedAt, config.eventMinCoveragePct)
  const above20 = countMetric(states, (state) => state.aboveEma20)
  const above200 = countMetric(states, (state) => state.aboveEma200)
  const emaAlignment = countMetric(states, (state) => state.ema20AboveEma200)
  const tickerVolumes = finite(states.map((state) => state.quoteVolume24h))
  const candleVolumes = finite(states.map((state) => state.closedCandleQuoteVolume24h))
  // A base unit of one symbol cannot be added to a base unit of another symbol.
  // Use the exchange's actual quote-side taker volume, excluding incomplete windows.
  const flows = states.filter((s) => s.takerBuyQuote24h !== null && s.closedCandleQuoteVolume24h !== null)
  const aggregateTakerBuy = flows.length ? flows.reduce((sum, s) => sum + s.takerBuyQuote24h!, 0) : null
  const totalTaker = flows.length ? flows.reduce((sum, s) => sum + s.closedCandleQuoteVolume24h!, 0) : null
  const aggregateTakerSell = aggregateTakerBuy !== null && totalTaker !== null ? totalTaker - aggregateTakerBuy : null
  const breadth = (field: 'h1' | 'h6' | 'h24', thresholds: number[]) => thresholds.map((thresholdPct) => {
    const values = finite(states.map((state) => state.returnsPct[field]))
    const count = values.filter((value) => value <= thresholdPct).length
    return { thresholdPct, count, universeSize: values.length, pct: values.length ? count / values.length * 100 : null }
  })
  const drawdownBreadth = [-5, -10, -15, -20, -30].map((thresholdPct) => {
    const values = finite(states.map((state) => state.drawdown6hPct))
    const count = values.filter((value) => value <= thresholdPct).length
    return { thresholdPct, count, universeSize: values.length, pct: values.length ? count / values.length * 100 : null }
  })
  return {
    computedAt, coverage,
    status: {
      regimeV2,
      universeSize: input.ranking.length, computedSymbols: states.length,
      coveragePct: input.ranking.length ? states.length / input.ranking.length * 100 : 0,
      returnsPct: {
        m15: distribution(states.map((state) => state.returnsPct.m15)),
        h1: distribution(states.map((state) => state.returnsPct.h1)),
        h6: distribution(states.map((state) => state.returnsPct.h6)),
        h24: distribution(states.map((state) => state.returnsPct.h24)),
      },
      drawdown6hPct: distribution(states.map((state) => state.drawdown6hPct)),
      ema: {
        coverage: Math.min(above20.universeSize, above200.universeSize),
        aboveEma20Pct: above20.pct, aboveEma200Pct: above200.pct, ema20AboveEma200Pct: emaAlignment.pct,
        medianDistanceFromEma20Pct: distribution(states.map((state) => state.distanceFromEma20Pct)).median,
        medianDistanceFromEma200Pct: distribution(states.map((state) => state.distanceFromEma200Pct)).median,
      },
      volume: {
        tickerCoverage: tickerVolumes.length,
        aggregateQuoteVolume24h: tickerVolumes.length ? tickerVolumes.reduce((sum, value) => sum + value, 0) : null,
        medianQuoteVolume24h: tickerVolumes.length ? median(tickerVolumes) : null,
        aggregateClosedCandleQuoteVolume24h: candleVolumes.length ? candleVolumes.reduce((sum, value) => sum + value, 0) : null,
      },
      takerFlow: {
        coverage: flows.length, aggregateTakerBuyBase24h: null, aggregateTakerSellBase24h: null,
        aggregateTakerBuyQuote24h: aggregateTakerBuy, aggregateTakerSellQuote24h: aggregateTakerSell,
        aggregateTakerBuyRatio24h: aggregateTakerBuy !== null && totalTaker !== null ? ratio(aggregateTakerBuy, totalTaker) : null,
        aggregateTakerImbalance24h: aggregateTakerBuy !== null && aggregateTakerSell !== null && totalTaker !== null && totalTaker > 0
          ? (aggregateTakerBuy - aggregateTakerSell) / totalTaker : null,
      },
      stress: {
        status: !latestStress?.sufficientCoverage ? 'UNAVAILABLE' : latestStress.stressActive ? 'ACTIVE' : 'INACTIVE',
        conditionCount: latestStress?.sufficientCoverage ? latestStress.conditionsMet : null, minimumConditions: config.eventStress.minimumConditions,
        candidate: latestStress,
      },
    },
    breadth: {
      belowReturnThresholds: breadth('h24', [-5, -10, -15, -20]), belowDrawdownThresholds: drawdownBreadth,
      aboveEma20: above20, aboveEma200: above200, ema20AboveEma200: emaAlignment,
    },
    symbols: states,
    stress: {
      current: latestStress, recent: diagnostics.slice(-96), thresholds: config.eventStress,
      minimumCoveragePct: config.eventMinCoveragePct,
    },
  }
}
