import assert from 'node:assert/strict'
import Fastify from 'fastify'
import type { BinanceSymbol, BinanceTicker, MarketCandle } from '../server/binance/types.ts'
import { modelConfig } from '../server/config/model.ts'
import { registerRoutes } from '../server/api/routes.ts'
import { buildAlwaysOnMarketSnapshot } from '../server/domain/marketState.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'

const intervalMs = 15 * 60_000
const startAt = 1_787_000_000_000

function candles(drift: number, takerRatio: number): MarketCandle[] {
  return Array.from({ length: 240 }, (_, index) => {
    const open = 100 + drift * index
    const close = 100 + drift * (index + 1)
    const volume = 100 + index
    const t = startAt + index * intervalMs
    return {
      t, o: open, h: Math.max(open, close) * 1.001, l: Math.min(open, close) * 0.999,
      c: close, v: volume, closeTime: t + intervalMs - 1,
      quoteVolume: volume * close, takerBuyBase: volume * takerRatio, tradeCount: 100 + index,
    }
  })
}

const instruments: BinanceSymbol[] = [
  { symbol: 'UPUSDT', baseAsset: 'UP', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
  { symbol: 'DOWNUSDT', baseAsset: 'DOWN', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
  { symbol: 'MISSINGUSDT', baseAsset: 'MISSING', quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' },
]
const series = new Map<string, MarketCandle[]>([
  ['UPUSDT', candles(0.1, 0.6)],
  ['DOWNUSDT', candles(-0.1, 0.4)],
])
const tickers = new Map<string, BinanceTicker>([
  ['UPUSDT', { symbol: 'UPUSDT', lastPrice: '124', priceChangePercent: '1', quoteVolume: '1000000' }],
  ['DOWNUSDT', { symbol: 'DOWNUSDT', lastPrice: '76', priceChangePercent: '-1', quoteVolume: '500000' }],
])

const snapshot = buildAlwaysOnMarketSnapshot({
  ranking: instruments, candles: series, tickers, failures: new Map([['MISSINGUSDT', 'request failed: fixture']]),
}, modelConfig)

assert.equal(snapshot.status.universeSize, 3)
assert.equal(snapshot.status.computedSymbols, 2)
assert.equal(snapshot.coverage.computed, 2)
assert.equal(snapshot.coverage.excluded[0]?.symbols[0], 'MISSINGUSDT')
assert.equal(snapshot.computedAt, series.get('UPUSDT')!.at(-1)!.closeTime)
assert.notEqual(snapshot.status.returnsPct.h24.median, null)
assert.notEqual(snapshot.status.drawdown6hPct.p10, null)
assert.equal(snapshot.status.ema.coverage, 2)
assert.equal(snapshot.status.ema.aboveEma20Pct, 50)
assert.equal(snapshot.status.ema.aboveEma200Pct, 50)
assert.equal(snapshot.status.ema.ema20AboveEma200Pct, 50)
assert.equal(snapshot.status.volume.aggregateQuoteVolume24h, 1_500_000)
assert(Math.abs(snapshot.status.takerFlow.aggregateTakerBuyRatio24h! - 0.5) < 1e-12)
assert(Math.abs(snapshot.status.takerFlow.aggregateTakerImbalance24h!) < 1e-12)
assert.equal(snapshot.status.stress.candidate?.knownAt, snapshot.computedAt)
assert.equal(snapshot.stress.current?.knownAt, snapshot.computedAt)
assert(snapshot.breadth.belowDrawdownThresholds.some((item) => item.thresholdPct === -10))
assert.equal(snapshot.symbols.find((symbol) => symbol.symbol === 'UPUSDT')?.dataQuality.closedCandles, true)

const app = Fastify({ logger: false })
const service = {
  getMarketSnapshot: () => snapshot,
  status: () => ({ ok: true }),
  isInitialized: () => true,
  getActiveEvent: () => null,
} as unknown as SnapshotService
await registerRoutes(app, service)

const statusResponse = await app.inject({ method: 'GET', url: '/api/market/status' })
assert.equal(statusResponse.statusCode, 200)
assert.equal(statusResponse.json().data.universeSize, 3)
assert.equal(statusResponse.json().computedAt, snapshot.computedAt)

const symbolsResponse = await app.inject({ method: 'GET', url: '/api/market/symbols?search=UP' })
assert.equal(symbolsResponse.statusCode, 200)
assert.equal(symbolsResponse.json().data.matched, 1)

const symbolResponse = await app.inject({ method: 'GET', url: '/api/market/symbols/upusdt' })
assert.equal(symbolResponse.statusCode, 200)
assert.equal(symbolResponse.json().data.symbol, 'UPUSDT')

const missingResponse = await app.inject({ method: 'GET', url: '/api/market/symbols/unknown' })
assert.equal(missingResponse.statusCode, 404)
await app.close()

console.log('✓ always-on market calculations and API contracts verified')
