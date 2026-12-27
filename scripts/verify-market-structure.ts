import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { BinanceClient, BinanceHttpError } from '../server/binance/client.ts'
import { BinanceMarketStructureService } from '../server/services/marketStructureService.ts'
import type { MarketDataCache } from '../server/services/marketDataCache.ts'
import type { StorageRepositories } from '../server/storage/types.ts'
import { defaultMarketStructureThresholds } from '../server/domain/marketStructureState.ts'
import { VenueHttpError, type HttpRequest } from '../server/venues/http.ts'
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

assert.deepEqual(normalizeOpenInterest([
  { symbol: 'BTCUSDT', sumOpenInterest: ' ', sumOpenInterestValue: '', timestamp: at },
], at), [])
assert.deepEqual(normalizeFundingHistory([{ symbol: 'BTCUSDT', fundingRate: '', fundingTime: at }], at), [])
assert.deepEqual(normalizeCurrentFunding([{
  symbol: 'BTCUSDT', markPrice: '100', indexPrice: '99.9', lastFundingRate: ' ',
  interestRate: '0', nextFundingTime: at + interval, time: at,
}], [], at), [])
assert.equal(takerFlowFromCandles([{ ...candles[0], takerBuyBase: 11 }]).takerBuyRatio, null)
assert.equal(normalizeLiquidation({ ...message('BUY', at), E: NaN }, at), null)

const raw = [at - interval, '1', '1', '1', '1', '10', at - 1, '10', 2, '7', '7', '0']
const payloads: Record<string, unknown> = {
  '/fapi/v1/klines': [raw],
  '/futures/data/openInterestHist': [at - 16 * interval, at].map((timestamp, i) => ({
    symbol: 'BTCUSDT', timestamp, sumOpenInterest: String(100 + i * 2), sumOpenInterestValue: '1000',
  })),
  '/fapi/v1/fundingRate': [{ symbol: 'BTCUSDT', fundingTime: at - interval, fundingRate: '0.0001' }],
  '/fapi/v1/premiumIndex': [{ symbol: 'BTCUSDT', time: at, nextFundingTime: at + interval,
    markPrice: '100', indexPrice: '100', lastFundingRate: '0.0002' }],
  '/fapi/v1/fundingInfo': [],
}
const client = new BinanceClient({ timeoutMs: 500, retryLimit: 1, transport: {
  async request<T>({ url, query }: HttpRequest) {
    const path = new URL(url).pathname
    if (!(path in payloads)) throw new VenueHttpError(429, path, 'quota')
    if (path === '/fapi/v1/klines') assert.equal(query?.limit, 1)
    return { data: payloads[path] as T, receivedAt: Date.now(), latencyMs: 1 }
  },
} })
assert.equal((await client.klines('BTCUSDT', '15m', 1))[0].takerBuyQuote, 7)
raw[10] = ''
assert.equal((await client.klines('BTCUSDT', '15m', { limit: 1 }))[0].takerBuyQuote, undefined)
raw[9] = ' '
await assert.rejects(client.klines('BTCUSDT', '15m', 1), /Invalid 15m candle/)
await assert.rejects(client.tickers24h(), (error) => error instanceof BinanceHttpError && error.status === 429)

const bars = Array.from({ length: 17 }, (_, i) => ({
  ...candles[0], t: at + (i - 17) * interval, closeTime: at + (i - 16) * interval - 1,
}))
const cache = { snapshot: () => ({
  ranking: [{ symbol: 'BTCUSDT' }], tickers: new Map(), candles: new Map([['BTCUSDT', bars]]),
}) } as unknown as MarketDataCache
class TestSocket extends EventTarget {
  readyState: number = WebSocket.OPEN
  close() {
    this.readyState = WebSocket.CLOSED
    this.dispatchEvent(new Event('close'))
  }
  sendFrame() {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(message('BUY', Date.now() - 1)) }))
  }
}
const sockets: TestSocket[] = []
const sessionEnds: number[] = []
const storage = {
  instruments: { getByVenueSymbol: () => null },
  coverageIntervals: {
    closeDangling: () => {}, start: () => {},
    finish: (_id: string, at: number) => sessionEnds.push(at),
  },
} as unknown as StorageRepositories
const service = new BinanceMarketStructureService(client, cache, storage, {
  symbolLimit: 1, concurrency: 1, oiRefreshMs: 300_000, fundingRefreshMs: 30_000,
  historyRefreshMs: 1_800_000, liquidationRetentionMs: 86_400_000, liquidationSilenceMs: 1000,
  websocketUrl: 'wss://fixture.invalid', stateThresholds: defaultMarketStructureThresholds,
}, () => {
  const socket = new TestSocket()
  sockets.push(socket)
  return socket as unknown as WebSocket
})
mock.timers.enable({ apis: ['Date', 'setTimeout'], now: at + 50 })
try {
  service.start()
  sockets[0].dispatchEvent(new Event('open'))
  await service.settle()
  const state = service.state('BTCUSDT')!
  assert.equal(state.window.endAt, at - 1)
  assert.equal(state.openInterest.changePct, 2)
  assert.equal(state.funding.source, 'CURRENT')
  assert.equal(state.funding.knownAt, at + 50)
  service.ingestTakerFromCache()
  assert.equal(service.symbol('BTCUSDT').takerFlow, null)
  mock.timers.tick(800)
  sockets[0].sendFrame()
  mock.timers.tick(900)
  assert.equal(service.status().liquidationStream, 'CONNECTED')
  mock.timers.tick(100)
  assert.equal(service.status().liquidationStream, 'DEGRADED')
  assert.equal(service.status().liquidationCoverageFrom, null)
  assert.deepEqual(sessionEnds, [at + 850])
  mock.timers.tick(500)
  assert.equal(sockets.length, 2)
  sockets[1].dispatchEvent(new Event('open'))
  const newSession = service.status().liquidationCoverageFrom
  assert.equal(newSession, at + 2350)
  sockets[0].sendFrame()
  sockets[0].close()
  assert.equal(service.status().liquidationCoverageFrom, newSession)
  assert.equal(service.symbol('BTCUSDT').liquidations.raw.length, 1)
  sockets[1].dispatchEvent(new Event('error'))
  service.stop()
  mock.timers.tick(5000)
  assert.equal(sockets.length, 2)
  assert.equal(service.status().liquidationStream, 'DISCONNECTED')
} finally {
  service.stop()
  mock.timers.reset()
}
console.log('✓ OI, funding, liquidation reconnects, closed windows, and Binance transport verified')
