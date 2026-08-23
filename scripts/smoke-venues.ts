import { BinanceVenueAdapter } from '../server/venues/binanceAdapter.ts'
import { BybitVenueAdapter } from '../server/venues/bybitAdapter.ts'
import { HyperliquidVenueAdapter } from '../server/venues/hyperliquidAdapter.ts'
import { FetchJsonTransport } from '../server/venues/http.ts'
import { OkxVenueAdapter } from '../server/venues/okxAdapter.ts'
import type { NormalizedInstrument, VenueAdapter } from '../server/venues/types.ts'

const http = new FetchJsonTransport({ timeoutMs: 15_000, retryLimit: 2 })
const adapters: VenueAdapter[] = [
  new BinanceVenueAdapter(http), new OkxVenueAdapter(http),
  new BybitVenueAdapter(http), new HyperliquidVenueAdapter(http),
]

function btcPerpetual(instruments: NormalizedInstrument[]): NormalizedInstrument | null {
  return instruments.find((row) => row.marketType === 'PERPETUAL' && row.base === 'BTC'
    && ['USDT', 'USDC', 'USD'].includes(row.quote) && row.status === 'TRADING') ?? null
}

const results = []
for (const adapter of adapters) {
  const instruments = await adapter.getInstruments()
  if (instruments.status !== 'SUPPORTED') throw new Error(`${adapter.venue} instruments unsupported`)
  const instrument = btcPerpetual(instruments.data)
  if (!instrument) throw new Error(`${adapter.venue} BTC perpetual not found`)
  const [ticker, top, funding, oi, mark, index, depth, health] = await Promise.all([
    adapter.getTicker(instrument), adapter.getTopOfBook(instrument), adapter.getFunding(instrument),
    adapter.getOpenInterest(instrument), adapter.getMarkPrice(instrument), adapter.getIndexPrice(instrument),
    adapter.getDepth(instrument, 20), adapter.health(),
  ])
  const checks = { ticker, top, funding, oi, mark, index, depth, health }
  for (const [name, value] of Object.entries(checks)) {
    if (value.status !== 'SUPPORTED') throw new Error(`${adapter.venue} ${name} unexpectedly unsupported: ${value.reason}`)
  }
  results.push({
    venue: adapter.venue, instruments: instruments.data.length, btcPerpetual: instrument.venueSymbol,
    marketTypes: [...new Set(instruments.data.map((row) => row.marketType))],
    bid: top.status === 'SUPPORTED' ? top.data.bid : null,
    ask: top.status === 'SUPPORTED' ? top.data.ask : null,
    fundingIntervalHours: funding.status === 'SUPPORTED' ? funding.data.intervalHours : null,
    oiRawUnit: oi.status === 'SUPPORTED' ? oi.data.rawUnit : null,
    depthBids: depth.status === 'SUPPORTED' ? depth.data.bids.length : 0,
    depthAsks: depth.status === 'SUPPORTED' ? depth.data.asks.length : 0,
    health: health.status === 'SUPPORTED' ? health.data.state : 'UNSUPPORTED',
  })
}

console.log(JSON.stringify({ checkedAt: Date.now(), publicDataOnly: true, results }, null, 2))
