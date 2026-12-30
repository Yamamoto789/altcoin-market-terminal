import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OrderArchive, type OrderRecorder } from '../server/storage/orderArchive.ts'
import { ReferenceL3Book } from '../server/compute/l3Book.ts'
import { setTimeout as pause } from 'node:timers/promises'
import { RawOrderStream } from '../server/venues/l3Stream.ts'
import { browserWebSocketFactory, type WebSocketLike } from '../server/venues/streamTypes.ts'

await Promise.all(['tBTCF0:USTF0', 'tBTCUSD'].map(async symbol => {
  const dir = mkdtempSync(join(tmpdir(), 'amt-l3-'))
  const file = join(dir, 'orders.sqlite')
  const archive = new OrderArchive(file)
  const expected: { at: number; sequence: number; update: Parameters<OrderRecorder>[3] }[] = []
  let socket: WebSocketLike | undefined
  const feed = new RawOrderStream(symbol, url => {
    socket = browserWebSocketFactory(url)
    let channel = 0
    socket.addEventListener('message', ({ data }) => {
      if (typeof data !== 'string') return
      const row = JSON.parse(data)
      if (row.event === 'subscribed') channel = row.chanId
      if (Array.isArray(row) && !channel && row.at(-1) === 1) console.log(symbol, 'first data frame before subscription confirmation')
    })
    return socket
  }, Date.now, (market, at, sequence, update, read) => {
    expected.push({ at, sequence, update })
    archive.record(market, at, sequence, update, read)
  })
  feed.start()
  try {
    let since = 0, first = 0, reconnect = process.argv.includes('--reconnect')
    const end = Date.now() + 60_000
    let resets = 0
    while (Date.now() < end) {
      await pause(200)
      const { state, engine, orders, checks, sequence, resets: count, error } = feed.snapshot()
      if (count !== resets) {
        console.log(symbol, 'reset', count, error)
        resets = count
        since = 0
      }
      if (!orders || !sequence) continue
      assert.equal(state, 'LIVE')
      assert(orders.bids[0].price < orders.asks[0].price)
      const rows = orders.bids.concat(orders.asks)
      assert.equal(new Set(rows.map(row => row.id)).size, rows.length)
      if (!since) { since = Date.now(); first = sequence }
      if (Date.now() - since < 8000 || sequence <= first) continue
      console.log(symbol, engine, orders.bids.length, orders.asks.length, { sequence, checks, resets })
      if (!reconnect) {
        assert.equal(resets, process.argv.includes('--reconnect') ? 1 : 0)
        return
      }
      reconnect = false
      socket!.close(1000, 'reconnect test')
      since = 0
    }
    throw Error(symbol + ' timeout ' + feed.snapshot().error)
  } finally {
    feed.stop()
    archive.close()
    try {
      const reader = new OrderArchive(file, false)
      try {
        // Reconstruct sequentially from the accepted wire events, independently
        // of persisted checkpoints. Compare every visible order on every frame.
        const reference = new ReferenceL3Book(512)
        let after: number | undefined
        let count = 0, gaps = 0
        for (;;) {
          const page = reader.page(symbol, { after, limit: 37 })
          if (!page.length) break
          for (const row of page) {
            const { at, sequence: seq, update } = expected[count++]
            assert.equal(row.at, at)
            if (update) {
              assert(reference.apply(update.snapshot, update.orders))
              assert.equal(row.sequence, seq)
              assert.equal(row.kind, update.snapshot ? 'snapshot' : 'update')
              assert.deepEqual(row.change, update.snapshot ? null : update.orders[0])
              assert.deepEqual(row.orders, reference.read(100))
            } else {
              reference.reset()
              gaps++
              assert.equal(row.kind, 'gap')
              assert.equal(row.orders, null)
            }
            after = row.id
          }
        }
        assert.equal(count, expected.length)
        if (count) {
          assert(gaps >= (process.argv.includes('--reconnect') ? 2 : 1))
          console.log(symbol, 'exact L3 replay after reopen', { count, gaps })
        }
      } finally { reader.close() }
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }
}))
