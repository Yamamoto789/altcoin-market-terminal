// Explicit opt-in, public depth only. Temporary local archive only.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DepthArchive } from '../server/storage/depthArchive.ts'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { VenueDepthStream } from '../server/venues/l2Stream.ts'
import { venueStreamProtocols } from '../server/venues/streamProtocols.ts'
import { browserWebSocketFactory } from '../server/venues/streamTypes.ts'
import { createVenueAdapters } from '../server/venues/registry.ts'
import { FetchJsonTransport } from '../server/venues/http.ts'

const adapters = createVenueAdapters(new FetchJsonTransport({ timeoutMs: 10_000, retryLimit: 1 }))
const tests = await Promise.allSettled(adapters.map(async adapter => {
  const { venue } = adapter
  const protocol = venueStreamProtocols().find(p => p.venue === venue)!
  const venueSymbol = { BINANCE: 'BTCUSDT', BYBIT: 'BTCUSDT', OKX: 'BTC-USDT-SWAP', HYPERLIQUID: 'BTC' }[venue]
  const quote = venue === 'HYPERLIQUID' ? 'USDC' : 'USDT'
  let socket: ReturnType<typeof browserWebSocketFactory> | undefined
  let reconnect = process.argv.includes('--reconnect')
  const dir = mkdtempSync(join(tmpdir(), 'amt-l2-'))
  const path = join(dir, 'depth.db')
  const archive = new DepthArchive(path)
  const id = venue + ':PERPETUAL:' + venueSymbol
  const expected: unknown[] = []
  const stream = new VenueDepthStream({
    record(instrument, at, depth) {
      const pair = ({ price, quantity }: { price: number; quantity: number }) => ({ price, quantity })
      expected.push({ at, depth: depth && { knownAt: depth.knownAt, sequence: depth.sequence, bids: depth.bids.map(pair), asks: depth.asks.map(pair) } })
      archive.record(instrument, at, depth)
    },
    adapter, protocol, factory: url => socket = browserWebSocketFactory(url), config: {}, now: Date.now, limit: 20, staleMs: 5000,
    snapshotOnly: false, instruments: [{
      venue, venueSymbol, id, canonicalId: venueSymbol, base: 'BTC', quote, settle: quote,
      contractType: 'LINEAR', marketType: 'PERPETUAL', quantityUnit: venue === 'OKX' ? 'CONTRACTS' : 'BASE',
      contractMultiplier: null, contractMultiplierUnit: null, tickSize: null, quantityStep: null, fundingIntervalHours: null,
      expiryAt: null, status: 'TRADING', indexSymbol: null, observedAt: Date.now(), metadata: { apiFamily: 'USDM' },
    }],
  })
  stream.start()
  try {
    const deadline = Date.now() + (reconnect ? 60_000 : 35_000)
    let first = 0, streak = 0, resets = 0, seen = 0, knownAt = 0
    const ages: number[] = []
    while (Date.now() < deadline) {
      await pause(100)
      const { depth, status } = stream.get(venueSymbol, Date.now())!
      if (resets !== status.resets) {
        console.log(venue, 'resync', status.error)
        resets = status.resets
        first = streak = 0
        seen = status.applied
      }
      if (status.sourceAt && ages.length < 15) {
        ages.push(Date.now() - status.sourceAt)
        if (ages.length === 15) console.log(venue, 'source age range ms', Math.min(...ages), Math.max(...ages))
      }
      if (!depth) continue
      assert(depth.bids.length === 20 && depth.asks.length === 20)
      assert(depth.bids[0].price < depth.asks[0].price)
      for (const [side, direction] of [[depth.bids, -1], [depth.asks, 1]] as const) {
        assert(side.every((level, i) => level.quantity > 0 && (!i || (level.price - side[i - 1].price) * direction > 0)))
      }
      assert(depth.knownAt <= Date.now())
      if (depth.knownAt === knownAt) continue
      knownAt = depth.knownAt
      seen = status.applied
      first ||= Date.now()
      if (++streak >= 5 && Date.now() - first >= 5000) {
        if (reconnect) {
          reconnect = false
          socket!.close(1000, 'smoke reconnect')
          first = streak = 0
          continue
        }
        if (process.argv.includes('--reconnect')) assert(resets >= 1)
        console.log(venue, venueSymbol, status.engine, '20x20', { updates: seen, resets, elapsed: Date.now() - first })
        return
      }
    }
    throw new Error(venue + ' timeout ' + JSON.stringify(stream.get(venueSymbol, Date.now())?.status))
  } finally {
    stream.stop()
    archive.close()
    const reader = new DepthArchive(path, false)
    try {
      const actual: unknown[] = []
      let after = 0
      for (;;) {
        const rows = reader.page(id, { after, limit: 37 })
        if (!rows.length) break
        for (const { at, depth } of rows) actual.push({ at, depth })
        after = rows.at(-1)!.id
      }
      assert.deepEqual(actual, expected)
      if (actual.length) {
        const gaps = reader.page(id, { limit: actual.length }).filter(row => !row.depth)
        if (process.argv.includes('--reconnect')) assert(gaps.length >= 2)
        console.log(venue, 'exact replay after reopen', actual.length, 'frames including', gaps.length, 'gaps')
      }
    } finally {
      reader.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}))
for (const test of tests) if (test.status === 'rejected') { console.error(test.reason); process.exitCode = 1 }
