import assert from 'node:assert/strict'
import { modelConfig } from '../server/config/model.ts'
import { MarketDataCache } from '../server/services/marketDataCache.ts'
import { SnapshotService } from '../server/services/snapshotService.ts'
import { BinanceClient } from '../server/binance/client.ts'
import { discoverUniverse } from '../server/binance/universe.ts'
import { validateCandles } from '../server/domain/validation.ts'

const client = new BinanceClient({ timeoutMs: 10_000, retryLimit: 3 })
const info = await client.exchangeInfo()
const universe = discoverUniverse(info, [])
const sample = universe.ranking.slice(0, 3)
const [tickers, ...series] = await Promise.all([
  client.tickers24h(),
  ...sample.map((instrument) => client.klines(instrument.symbol, '15m', 10)),
])
for (let index = 0; index < sample.length; index += 1) {
  const closed = series[index].filter((candle) => candle.closeTime < Date.now())
  const error = validateCandles(closed, 900_000)
  if (error) throw new Error(`${sample[index].symbol}: ${error}`)
}
const tickerSymbols = new Set(tickers.map((ticker) => ticker.symbol))
if (!sample.every((instrument) => tickerSymbols.has(instrument.symbol))) throw new Error('Ticker response omitted a sampled symbol.')
// Check the actual timestamp-bounded cache and analysis worker on the same
// small public sample. No persistence, local configuration file or full sweep.
const config = { ...modelConfig, excludedSymbols: [], eventStartAt: null, eventStressPeakAt: null }
const cache = new MarketDataCache({
  exchangeInfo: async () => ({ symbols: sample }),
  tickers24h: async () => tickers,
  klines: client.klines.bind(client),
}, config)
const service = new SnapshotService(cache, config)
await cache.initialize()
await service.rebuild()
const status = service.status()
assert(status.ready, status.lastError ?? 'sample snapshot failed')
assert.equal(status.universe.loaded, sample.length)
console.log(JSON.stringify({
  sampleMarketReady: status.ready, sampleMarketComputedAt: status.computedAt,
  activeUsdtPerpetuals: universe.active.length,
  rankingUniverse: universe.ranking.length,
  sample: sample.map((instrument, index) => ({ symbol: instrument.symbol, closedKlines: series[index].filter((candle) => candle.closeTime < Date.now()).length })),
  tickerCount: tickers.length,
}, null, 2))
