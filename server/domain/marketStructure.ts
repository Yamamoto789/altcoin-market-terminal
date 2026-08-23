import type {
  BinanceFundingInfoRow, BinanceFundingRateRow, BinanceLiquidationMessage,
  BinanceOpenInterestRow, BinancePremiumIndexRow, MarketCandle,
} from '../binance/types.ts'
import { robustZ } from './statistics.ts'

export interface NormalizedOpenInterest {
  symbol: string
  exchangeTimestamp: number
  intervalStart: number
  intervalEnd: number
  knownAt: number
  ingestedAt: number
  openInterest: number
  notionalOpenInterest: number | null
  change: number | null
  changePct: number | null
  normalizedChange: number | null
}

export interface NormalizedFunding {
  symbol: string
  exchangeTimestamp: number
  knownAt: number
  ingestedAt: number
  fundingRate: number
  markPrice: number | null
  rateType: 'Regular' | 'Special' | null
}

export interface CurrentFundingState {
  symbol: string
  exchangeTimestamp: number
  knownAt: number
  ingestedAt: number
  lastFundingRate: number
  nextFundingTime: number
  markPrice: number
  indexPrice: number
  fundingIntervalHours: number | null
  adjustedCap: number | null
  adjustedFloor: number | null
}

export interface NormalizedLiquidation {
  symbol: string
  exchangeTimestamp: number
  knownAt: number
  ingestedAt: number
  side: 'LONG' | 'SHORT'
  quantity: number
  price: number
  notional: number
  sourceCompleteness: 'LATEST_PER_SYMBOL_PER_1000MS'
}

export interface LiquidationAggregate {
  windowStart: number
  windowEnd: number
  longLiquidationNotional: number
  shortLiquidationNotional: number
  count: number
  largestEvent: NormalizedLiquidation | null
  imbalance: number | null
}

const numberOrNull = (value: string | undefined): number | null => {
  if (value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function normalizeOpenInterest(rows: BinanceOpenInterestRow[], ingestedAt: number, intervalMs = 15 * 60_000): NormalizedOpenInterest[] {
  const ordered = [...rows].sort((a, b) => a.timestamp - b.timestamp)
  const result: NormalizedOpenInterest[] = []
  const historicalChanges: number[] = []
  for (let index = 0; index < ordered.length; index += 1) {
    const row = ordered[index]
    const openInterest = Number(row.sumOpenInterest)
    if (!Number.isFinite(openInterest)) continue
    const previous = result.at(-1)
    const change = previous ? openInterest - previous.openInterest : null
    const changePct = previous && previous.openInterest !== 0 ? change! / previous.openInterest * 100 : null
    if (changePct !== null) historicalChanges.push(changePct)
    const normalizedChange = changePct === null || historicalChanges.length < 3 ? null : robustZ(changePct, historicalChanges)
    result.push({
      symbol: row.symbol, exchangeTimestamp: row.timestamp,
      intervalStart: row.timestamp - intervalMs + 1, intervalEnd: row.timestamp,
      knownAt: row.timestamp, ingestedAt, openInterest,
      notionalOpenInterest: numberOrNull(row.sumOpenInterestValue), change, changePct, normalizedChange,
    })
  }
  return result
}

export function normalizeFundingHistory(rows: BinanceFundingRateRow[], ingestedAt: number): NormalizedFunding[] {
  return [...rows].sort((a, b) => a.fundingTime - b.fundingTime).flatMap((row) => {
    const fundingRate = Number(row.fundingRate)
    if (!Number.isFinite(fundingRate)) return []
    return [{
      symbol: row.symbol, exchangeTimestamp: row.fundingTime, knownAt: row.fundingTime,
      ingestedAt, fundingRate, markPrice: numberOrNull(row.markPrice), rateType: row.rateType ?? null,
    }]
  })
}

export function normalizeCurrentFunding(
  rows: BinancePremiumIndexRow[], fundingInfo: BinanceFundingInfoRow[], ingestedAt: number,
): CurrentFundingState[] {
  const info = new Map(fundingInfo.map((row) => [row.symbol, row]))
  return rows.flatMap((row) => {
    const values = [row.time, row.nextFundingTime, Number(row.lastFundingRate), Number(row.markPrice), Number(row.indexPrice)]
    if (!values.every(Number.isFinite)) return []
    const adjustment = info.get(row.symbol)
    return [{
      symbol: row.symbol, exchangeTimestamp: row.time, knownAt: ingestedAt, ingestedAt,
      lastFundingRate: Number(row.lastFundingRate), nextFundingTime: row.nextFundingTime,
      markPrice: Number(row.markPrice), indexPrice: Number(row.indexPrice),
      fundingIntervalHours: adjustment?.fundingIntervalHours ?? null,
      adjustedCap: numberOrNull(adjustment?.adjustedFundingRateCap),
      adjustedFloor: numberOrNull(adjustment?.adjustedFundingRateFloor),
    }]
  })
}

export function fundingKnownAt(rows: NormalizedFunding[], evaluationAt: number): NormalizedFunding | null {
  return rows.filter((row) => row.knownAt <= evaluationAt).sort((a, b) => b.knownAt - a.knownAt)[0] ?? null
}

export function normalizeLiquidation(message: BinanceLiquidationMessage, ingestedAt: number): NormalizedLiquidation | null {
  if (message.st !== undefined && message.st !== 1) return null
  const quantity = Number(message.o.z || message.o.l || message.o.q)
  const price = Number(message.o.ap || message.o.p)
  if (!Number.isFinite(quantity) || !Number.isFinite(price) || quantity < 0 || price < 0) return null
  return {
    symbol: message.o.s, exchangeTimestamp: message.o.T, knownAt: message.E,
    ingestedAt, side: message.o.S === 'SELL' ? 'LONG' : 'SHORT', quantity, price,
    notional: quantity * price, sourceCompleteness: 'LATEST_PER_SYMBOL_PER_1000MS',
  }
}

export function aggregateLiquidations(rows: NormalizedLiquidation[], windowMs: number): LiquidationAggregate[] {
  const groups = new Map<number, NormalizedLiquidation[]>()
  for (const row of rows) {
    const start = Math.floor(row.exchangeTimestamp / windowMs) * windowMs
    groups.set(start, [...(groups.get(start) ?? []), row])
  }
  return [...groups].sort(([a], [b]) => a - b).map(([windowStart, events]) => {
    const long = events.filter((event) => event.side === 'LONG').reduce((sum, event) => sum + event.notional, 0)
    const short = events.filter((event) => event.side === 'SHORT').reduce((sum, event) => sum + event.notional, 0)
    const total = long + short
    return {
      windowStart, windowEnd: windowStart + windowMs - 1,
      longLiquidationNotional: long, shortLiquidationNotional: short, count: events.length,
      largestEvent: [...events].sort((a, b) => b.notional - a.notional)[0] ?? null,
      imbalance: total > 0 ? (long - short) / total : null,
    }
  })
}

export function takerFlowFromCandles(candles: MarketCandle[]) {
  if (!candles.length) return { takerBuyBase: null, takerSellBase: null, takerBuyRatio: null, takerImbalance: null }
  const total = candles.reduce((sum, candle) => sum + candle.v, 0)
  const buy = candles.reduce((sum, candle) => sum + candle.takerBuyBase, 0)
  const sell = Math.max(0, total - buy)
  return {
    takerBuyBase: buy, takerSellBase: sell,
    takerBuyRatio: total > 0 ? buy / total : null,
    takerImbalance: total > 0 ? (buy - sell) / total : null,
  }
}
