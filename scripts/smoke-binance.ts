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
console.log(JSON.stringify({
  activeUsdtPerpetuals: universe.active.length,
  rankingUniverse: universe.ranking.length,
  sample: sample.map((instrument, index) => ({ symbol: instrument.symbol, closedKlines: series[index].filter((candle) => candle.closeTime < Date.now()).length })),
  tickerCount: tickers.length,
}, null, 2))
