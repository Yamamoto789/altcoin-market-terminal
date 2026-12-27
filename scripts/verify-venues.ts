import assert from 'node:assert/strict'
import { BinanceVenueAdapter } from '../server/venues/binanceAdapter.ts'
import { BybitVenueAdapter } from '../server/venues/bybitAdapter.ts'
import { HyperliquidVenueAdapter } from '../server/venues/hyperliquidAdapter.ts'
import type { HttpRequest, HttpResponse, JsonHttpTransport } from '../server/venues/http.ts'
import { OkxVenueAdapter } from '../server/venues/okxAdapter.ts'
import { capabilityMatrix } from '../server/venues/registry.ts'

const observedAt = 1_787_800_000_000
const filter = [{ filterType: 'PRICE_FILTER', tickSize: '0.1' }, { filterType: 'LOT_SIZE', stepSize: '0.001' }]

class FixtureTransport implements JsonHttpTransport {
  async request<T>(request: HttpRequest): Promise<HttpResponse<T>> {
    const url = new URL(request.url)
    const query = { ...Object.fromEntries(url.searchParams), ...(request.query ?? {}) }
    let data: unknown
    if (url.hostname === 'binance-usdm.test') {
      if (url.pathname.endsWith('/exchangeInfo')) data = { symbols: [{ symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING', pair: 'BTCUSDT', filters: filter }] }
      else if (url.pathname.endsWith('/ticker/24hr')) data = { symbol: 'BTCUSDT', lastPrice: '60000', bidPrice: '59999', askPrice: '60001', bidQty: '2', askQty: '3', volume: '100', quoteVolume: '6000000' }
      else if (url.pathname.endsWith('/ticker/bookTicker')) data = { bidPrice: '59999', askPrice: '60001', bidQty: '2', askQty: '3' }
      else if (url.pathname.endsWith('/premiumIndex')) data = { symbol: 'BTCUSDT', markPrice: '60000', indexPrice: '59998', lastFundingRate: '0.0001', nextFundingTime: observedAt + 8 * 3_600_000, time: observedAt }
      else if (url.pathname.endsWith('/openInterest')) data = { symbol: 'BTCUSDT', openInterest: '123.4', time: observedAt }
      else if (url.pathname.endsWith('/depth')) data = { lastUpdateId: 1, E: observedAt, bids: [['59999', '2']], asks: [['60001', '3']] }
      else data = {}
    } else if (url.hostname === 'binance-coinm.test') {
      if (url.pathname.endsWith('/exchangeInfo')) data = { symbols: [
        { symbol: 'BTCUSD_PERP', pair: 'BTCUSD', baseAsset: 'BTC', quoteAsset: 'USD', marginAsset: 'BTC', contractType: 'PERPETUAL', contractSize: 100, status: 'TRADING', filters: filter },
        { symbol: 'BTCUSD_260925', pair: 'BTCUSD', baseAsset: 'BTC', quoteAsset: 'USD', marginAsset: 'BTC', contractType: 'CURRENT_QUARTER', contractSize: 100, deliveryDate: observedAt + 30 * 86_400_000, status: 'TRADING', filters: filter },
      ] }
      else data = {}
    } else if (url.hostname === 'binance-spot.test') {
      if (url.pathname.endsWith('/exchangeInfo')) data = { symbols: [{ symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', status: 'TRADING', filters: filter }] }
      else data = {}
    } else if (url.hostname === 'okx.test') {
      if (url.pathname.endsWith('/instruments')) {
        const type = String(query.instType)
        data = { code: '0', data: type === 'SPOT'
          ? [{ instId: 'BTC-USDT', instType: 'SPOT', baseCcy: 'BTC', quoteCcy: 'USDT', state: 'live', tickSz: '0.1', lotSz: '0.0001' }]
          : type === 'SWAP'
            ? [{ instId: 'BTC-USDT-SWAP', instType: 'SWAP', uly: 'BTC-USDT', settleCcy: 'USDT', ctType: 'linear', ctVal: '0.01', ctValCcy: 'BTC', state: 'live', tickSz: '0.1', lotSz: '1' },
               { instId: 'BTC-USD-SWAP', instType: 'SWAP', uly: 'BTC-USD', settleCcy: 'BTC', ctType: 'inverse', ctVal: '100', ctValCcy: 'USD', state: 'live' }]
            : [{ instId: 'BTC-USDT-260925', instType: 'FUTURES', uly: 'BTC-USDT', settleCcy: 'USDT', ctType: 'linear', ctVal: '0.01', ctValCcy: 'BTC', expTime: String(observedAt + 30 * 86_400_000), state: 'live', tickSz: '0.1', lotSz: '1' }] }
      } else if (url.pathname.endsWith('/ticker')) data = { code: '0', data: [{ instId: query.instId, last: '60000', bidPx: '59999', askPx: '60001', bidSz: '2', askSz: '3', vol24h: '1000', volCcy24h: '10', ts: String(observedAt) }] }
      else if (url.pathname.endsWith('/funding-rate')) data = { code: '0', data: [{ fundingRate: '0.0001', fundingTime: String(observedAt + 3_600_000), nextFundingTime: String(observedAt + 5 * 3_600_000) }] }
      else if (url.pathname.endsWith('/open-interest')) data = { code: '0', data: [{ oi: '1000', oiCcy: '10', oiUsd: '600000', ts: String(observedAt) }] }
      else if (url.pathname.endsWith('/mark-price')) data = { code: '0', data: [{ markPx: '60000', ts: String(observedAt) }] }
      else if (url.pathname.endsWith('/index-tickers')) data = { code: '0', data: [{ idxPx: '59998', ts: String(observedAt) }] }
      else if (url.pathname.endsWith('/books')) data = { code: '0', data: [{ bids: [['59999', '2', '0', '1']], asks: [['60001', '3', '0', '1']], seqId: '10', ts: String(observedAt) }] }
      else data = { code: '0', data: [{ ts: String(observedAt) }] }
    } else if (url.hostname === 'bybit.test') {
      if (url.pathname.endsWith('/instruments-info')) {
        const category = String(query.category)
        data = { retCode: 0, result: { nextPageCursor: '', list: category === 'spot'
          ? [{ symbol: 'BTCUSDT', baseCoin: 'BTC', quoteCoin: 'USDT', status: 'Trading', priceFilter: { tickSize: '0.1' }, lotSizeFilter: { qtyStep: '0.0001' } }]
          : category === 'linear'
            ? [{ symbol: 'BTCUSDT', baseCoin: 'BTC', quoteCoin: 'USDT', settleCoin: 'USDT', contractType: 'LinearPerpetual', fundingInterval: 240, status: 'Trading', priceFilter: { tickSize: '0.1' }, lotSizeFilter: { qtyStep: '0.001' } }]
            : [{ symbol: 'BTCUSDZ26', baseCoin: 'BTC', quoteCoin: 'USD', settleCoin: 'BTC', contractType: 'InverseFutures', deliveryTime: String(observedAt + 30 * 86_400_000), status: 'Trading', priceFilter: { tickSize: '0.5' }, lotSizeFilter: { qtyStep: '1' } }] } }
      } else if (url.pathname.endsWith('/tickers')) data = { retCode: 0, result: { list: [{ symbol: query.symbol, lastPrice: '60000', bid1Price: '59999', ask1Price: '60001', bid1Size: '2', ask1Size: '3', volume24h: '100', turnover24h: '6000000', fundingRate: '0.0001', nextFundingTime: String(observedAt + 4 * 3_600_000), openInterest: '123', openInterestValue: '7380000', markPrice: '60000', indexPrice: '59998' }] } }
      else if (url.pathname.endsWith('/orderbook')) data = { retCode: 0, result: { b: [['59999', '2']], a: [['60001', '3']], u: 10, ts: observedAt } }
      else data = { retCode: 0, result: {}, time: observedAt }
    } else if (url.hostname === 'hyper.test') {
      const body = request.body as Record<string, unknown>
      if (body.type === 'metaAndAssetCtxs') data = [
        { universe: [{ name: 'BTC', szDecimals: 5, maxLeverage: 40 }, { name: 'kPEPE', szDecimals: 1 }] },
        [{ dayNtlVlm: '1000000', funding: '0.00001', markPx: '60000', midPx: '60000', openInterest: '123', oraclePx: '59998' }, { funding: '0.0002' }],
      ]
      else if (body.type === 'spotMetaAndAssetCtxs') data = [
        { tokens: [{ name: 'BTC', index: 1, szDecimals: 5 }, { name: 'USDC', index: 0, szDecimals: 2 }], universe: [{ name: 'BTC/USDC', tokens: [1, 0], isCanonical: true }] },
        [{ dayNtlVlm: '500000' }],
      ]
      else if (body.type === 'l2Book') data = { coin: body.coin, time: observedAt, levels: [[{ px: '59999', sz: '2', n: 1 }], [{ px: '60001', sz: '3', n: 1 }]] }
      else data = { BTC: '60000' }
    } else throw new Error(`Unhandled fixture URL ${request.url}`)
    return { data: data as T, receivedAt: observedAt, latencyMs: 1 }
  }
}

const transport = new FixtureTransport()
const binance = new BinanceVenueAdapter(transport, {
  usdMUrl: 'https://binance-usdm.test', coinMUrl: 'https://binance-coinm.test', spotUrl: 'https://binance-spot.test',
})
const okx = new OkxVenueAdapter(transport, 'https://okx.test')
const bybit = new BybitVenueAdapter(transport, 'https://bybit.test')
const hyperliquid = new HyperliquidVenueAdapter(transport, 'https://hyper.test')

const matrix = capabilityMatrix([binance, okx, bybit, hyperliquid])
assert.deepEqual(Object.keys(matrix), ['BINANCE', 'OKX', 'BYBIT', 'HYPERLIQUID'])
assert.equal(matrix.OKX.DEPTH, 'SUPPORTED')

const binanceInstruments = await binance.getInstruments()
assert.equal(binanceInstruments.status, 'SUPPORTED')
if (binanceInstruments.status !== 'SUPPORTED') throw new Error('fixture')
assert.equal(binanceInstruments.data.length, 4)
const binancePerp = binanceInstruments.data.find((row) => row.id === 'BINANCE:PERPETUAL:BTCUSDT')!
const binanceSpot = binanceInstruments.data.find((row) => row.marketType === 'SPOT')!
const binanceFuture = binanceInstruments.data.find((row) => row.marketType === 'FUTURE')!
assert.equal(binanceFuture.contractMultiplier, 100)
assert.equal(binanceFuture.contractMultiplierUnit, 'QUOTE')
assert.equal((await binance.getFunding(binanceSpot)).status, 'UNSUPPORTED')
const binanceOi = await binance.getOpenInterest(binancePerp)
assert.equal(binanceOi.status === 'SUPPORTED' ? binanceOi.data.rawUnit : null, 'BASE')
const binanceDepth = await binance.getDepth(binancePerp)
assert.equal(binanceDepth.status === 'SUPPORTED' ? binanceDepth.data.bids[0].quantityUnit : null, 'BASE')

const okxInstruments = await okx.getInstruments()
assert.equal(okxInstruments.status, 'SUPPORTED')
if (okxInstruments.status !== 'SUPPORTED') throw new Error('fixture')
const okxPerp = okxInstruments.data.find((row) => row.marketType === 'PERPETUAL')!
assert.equal(okxPerp.contractMultiplier, 0.01)
assert.equal(okxPerp.quantityUnit, 'CONTRACTS')
const inverse = okxInstruments.data.find(row => row.contractType === 'INVERSE')!
assert.deepEqual([inverse.base, inverse.quote, inverse.settle, inverse.contractMultiplierUnit], ['BTC', 'USD', 'BTC', 'QUOTE'])
const okxFunding = await okx.getFunding(okxPerp)
assert.equal(okxFunding.status === 'SUPPORTED' ? okxFunding.data.intervalHours : null, 4)
assert.equal(okxFunding.status === 'SUPPORTED' ? okxFunding.data.nextFundingAt : null, observedAt + 3_600_000)
const okxOi = await okx.getOpenInterest(okxPerp)
assert.equal(okxOi.status === 'SUPPORTED' ? okxOi.data.base : null, 10)

const bybitInstruments = await bybit.getInstruments()
assert.equal(bybitInstruments.status, 'SUPPORTED')
if (bybitInstruments.status !== 'SUPPORTED') throw new Error('fixture')
const bybitPerp = bybitInstruments.data.find((row) => row.marketType === 'PERPETUAL')!
const bybitFuture = bybitInstruments.data.find((row) => row.marketType === 'FUTURE')!
assert.equal(bybitPerp.fundingIntervalHours, 4)
assert.equal(bybitFuture.contractMultiplier, null)
assert.equal((await bybit.getDepth(bybitPerp)).status, 'SUPPORTED')

const hyperInstruments = await hyperliquid.getInstruments()
assert.equal(hyperInstruments.status, 'SUPPORTED')
if (hyperInstruments.status !== 'SUPPORTED') throw new Error('fixture')
const hyperPerp = hyperInstruments.data.find((row) => row.marketType === 'PERPETUAL')!
const mixedCase = hyperInstruments.data.find(row => row.base === 'KPEPE')!
assert.equal(mixedCase.venueSymbol, 'kPEPE')
const mixedFunding = await hyperliquid.getFunding(mixedCase)
assert.equal(mixedFunding.status === 'SUPPORTED' ? mixedFunding.data.rate : null, 0.0002)
const hyperSpot = hyperInstruments.data.find((row) => row.marketType === 'SPOT')!
assert.equal(hyperPerp.quantityStep, 0.00001)
assert.equal((await hyperliquid.getFunding(hyperSpot)).status, 'UNSUPPORTED')
const hyperOi = await hyperliquid.getOpenInterest(hyperPerp)
assert.equal(hyperOi.status === 'SUPPORTED' ? hyperOi.data.base : null, 123)
const hyperIndex = await hyperliquid.getIndexPrice(hyperPerp)
assert.equal(hyperIndex.status === 'SUPPORTED' ? hyperIndex.data.price : null, 59_998)
const hyperTicker = await hyperliquid.getTicker(hyperPerp)
assert.equal(hyperTicker.status === 'SUPPORTED' ? hyperTicker.data.last : 1, null)
assert.equal(hyperTicker.status === 'SUPPORTED' ? hyperTicker.data.bid : null, 59_999)

for (const adapter of [binance, okx, bybit, hyperliquid]) {
  const health = await adapter.health()
  assert.equal(health.status, 'SUPPORTED')
  assert.equal(health.status === 'SUPPORTED' ? health.data.state : null, 'CONNECTED')
}

console.log('✓ normalized Binance, OKX, Bybit, and Hyperliquid venue adapters verified')
