import assert from 'node:assert/strict'
import type { BinanceLiquidationMessage, MarketCandle } from '../server/binance/types.ts'
import {
  aggregateLiquidations, fundingKnownAt, normalizeCurrentFunding, normalizeFundingHistory,
  normalizeLiquidation, normalizeOpenInterest, takerFlowFromCandles,
} from '../server/domain/marketStructure.ts'

const interval = 15 * 60_000
const at = 1_787_700_000_000
const oi = normalizeOpenInterest([
  { symbol: 'BTCUSDT', sumOpenInterest: '100', sumOpenInterestValue: '1000', timestamp: at - 3 * interval },
  { symbol: 'BTCUSDT', sumOpenInterest: '110', sumOpenInterestValue: '1150', timestamp: at - 2 * interval },
  { symbol: 'BTCUSDT', sumOpenInterest: '99', sumOpenInterestValue: '1080', timestamp: at - interval },
  { symbol: 'BTCUSDT', sumOpenInterest: '118.8', sumOpenInterestValue: '1300', timestamp: at },
], at + 100)
assert.equal(oi[0].change, null)
assert.equal(oi[1].changePct, 10)
assert(Math.abs(oi[2].changePct! + 10) < 1e-12)
assert.notEqual(oi[3].normalizedChange, null)
assert.equal(oi[3].intervalEnd, at)
assert.equal(oi[3].knownAt, at)

const funding = normalizeFundingHistory([
  { symbol: 'BTCUSDT', fundingRate: '0.0001', fundingTime: at, markPrice: '100', rateType: 'Regular' },
  { symbol: 'BTCUSDT', fundingRate: '-0.0002', fundingTime: at - 8 * 3_600_000, markPrice: '98' },
], at + 200)
assert.equal(fundingKnownAt(funding, at - 1)?.fundingRate, -0.0002)
assert.equal(fundingKnownAt(funding, at)?.fundingRate, 0.0001)
assert.equal(fundingKnownAt(funding, at - 9 * 3_600_000), null)

const currentFunding = normalizeCurrentFunding([{
  symbol: 'BTCUSDT', markPrice: '100', indexPrice: '99.9', lastFundingRate: '0.0003',
  interestRate: '0.0001', nextFundingTime: at + 4 * 3_600_000, time: at,
}], [{
  symbol: 'BTCUSDT', adjustedFundingRateCap: '0.01', adjustedFundingRateFloor: '-0.01', fundingIntervalHours: 4,
}], at + 250)
assert.equal(currentFunding[0].knownAt, at + 250)
assert.equal(currentFunding[0].exchangeTimestamp, at)
assert.equal(currentFunding[0].fundingIntervalHours, 4)

const message = (side: 'BUY' | 'SELL', eventAt: number, st = 1): BinanceLiquidationMessage => ({
  e: 'forceOrder', E: eventAt + 1, st, ps: 'BTCUSDT',
  o: { s: 'BTCUSDT', S: side, o: 'LIMIT', f: 'IOC', q: '2', p: '100', ap: '101', X: 'FILLED', l: '2', z: '2', T: eventAt },
})
const long = normalizeLiquidation(message('SELL', at), at + 10)!
const short = normalizeLiquidation(message('BUY', at + 60_000), at + 60_010)!
assert.equal(long.side, 'LONG')
assert.equal(short.side, 'SHORT')
assert.equal(long.notional, 202)
assert.equal(normalizeLiquidation(message('SELL', at, 2), at + 10), null)
const liquidation = aggregateLiquidations([long, short], interval)[0]
assert.equal(liquidation.count, 2)
assert.equal(liquidation.longLiquidationNotional, 202)
assert.equal(liquidation.shortLiquidationNotional, 202)
assert.equal(liquidation.imbalance, 0)

const candles: MarketCandle[] = [
  { t: at - interval, closeTime: at - 1, o: 1, h: 1, l: 1, c: 1, v: 10, quoteVolume: 10, takerBuyBase: 7 },
  { t: at, closeTime: at + interval - 1, o: 1, h: 1, l: 1, c: 1, v: 10, quoteVolume: 10, takerBuyBase: 3 },
]
const taker = takerFlowFromCandles(candles)
assert.equal(taker.takerBuyBase, 10)
assert.equal(taker.takerSellBase, 10)
assert.equal(taker.takerBuyRatio, 0.5)
assert.equal(taker.takerImbalance, 0)

console.log('✓ OI, funding, liquidation, and taker-flow semantics verified')
