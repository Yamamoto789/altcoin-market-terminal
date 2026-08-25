import assert from 'node:assert/strict'
import { BinanceClient } from '../server/binance/client.ts'
import type { BinanceLiquidationMessage } from '../server/binance/types.ts'
import { normalizeCurrentFunding, normalizeFundingHistory, normalizeLiquidation, normalizeOpenInterest } from '../server/domain/marketStructure.ts'

const client = new BinanceClient({ timeoutMs: 10_000, retryLimit: 2 })
const ingestedAt = Date.now()
const [oiRows, fundingRows, premiumRows, fundingInfo] = await Promise.all([
  client.openInterestHistory('BTCUSDT', { period: '15m', limit: 5 }),
  client.fundingRateHistory('BTCUSDT', { limit: 5 }),
  client.premiumIndexes('BTCUSDT'),
  client.fundingInfo(),
])
const oi = normalizeOpenInterest(oiRows, ingestedAt)
const funding = normalizeFundingHistory(fundingRows, ingestedAt)
const current = normalizeCurrentFunding(premiumRows, fundingInfo, ingestedAt)
assert(oi.length > 0 && oi.every((row) => row.symbol === 'BTCUSDT' && row.knownAt === row.intervalEnd))
assert(funding.length > 0 && funding.every((row) => row.knownAt === row.exchangeTimestamp))
assert.equal(current[0]?.symbol, 'BTCUSDT')
assert(current[0]!.nextFundingTime > 0)

let liquidationFrame: ReturnType<typeof normalizeLiquidation> = null
const websocketState = await new Promise<'CONNECTED'>((resolve, reject) => {
  const socket = new WebSocket('wss://fstream.binance.com/market/ws/!forceOrder@arr')
  const timeout = setTimeout(() => { socket.close(); reject(new Error('Liquidation WebSocket did not connect within 10s')) }, 10_000)
  socket.addEventListener('open', () => {
    clearTimeout(timeout)
    resolve('CONNECTED')
    setTimeout(() => socket.close(), 2_000)
  })
  socket.addEventListener('message', (event) => {
    if (typeof event.data === 'string') liquidationFrame = normalizeLiquidation(JSON.parse(event.data) as BinanceLiquidationMessage, Date.now())
  })
  socket.addEventListener('error', () => reject(new Error('Liquidation WebSocket connection failed')))
})

console.log(JSON.stringify({
  symbol: 'BTCUSDT', oiRows: oi.length, oiCoverageFrom: oi[0].knownAt,
  fundingRows: funding.length, fundingCoverageFrom: funding[0].knownAt,
  currentFundingKnownAt: current[0].knownAt, nextFundingTime: current[0].nextFundingTime,
  fundingIntervalHours: current[0].fundingIntervalHours,
  liquidationStream: websocketState, liquidationFrameObserved: liquidationFrame !== null,
  liquidationHistoricalAvailable: false,
}, null, 2))
