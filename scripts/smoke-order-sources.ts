import { isDeepStrictEqual } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { OrderArchive } from '../server/storage/orderArchive.ts'
import { RawOrderStream } from '../server/venues/l3Stream.ts'
import { externalOrderSources, type OrderSource } from '../server/venues/orderSources.ts'

// Only explicitly configured sources. Never print endpoint URLs, frames or order IDs.
async function check(source: OrderSource) {
  const archive = new OrderArchive(':memory:')
  let revisions = 0
  const feed = new RawOrderStream(source.market, undefined, Date.now, (...args) => {
    archive.record(...args)
    if (args[3]) revisions++
  }, source)
  try {
    feed.start()
    const deadline = Date.now() + 45_000
    while (revisions < 2 && !feed.status().resets && Date.now() < deadline) await delay(100)
    const { state, error, orders, sequence } = feed.snapshot()
    if (state !== 'LIVE' || !orders || revisions < 2) throw Error(error ?? 'NO_SECOND_REVISION')
    const { bids, asks } = orders
    if (!bids.length || !asks.length || bids[0].price >= asks[0].price
      || bids.some((o, i) => i && o.price > bids[i - 1].price)
      || asks.some((o, i) => i && o.price < asks[i - 1].price)
      || new Set([...bids, ...asks].map(o => o.id)).size !== bids.length + asks.length) throw Error('INVALID_BOOK')
    feed.stop()
    archive.flush()
    const [last, gap] = archive.page(source.id, { before: Number.MAX_SAFE_INTEGER, limit: 2 })
    if (feed.snapshot().orders || gap?.kind !== 'gap' || last?.sequence !== sequence
      || !isDeepStrictEqual(last.orders, orders)) throw Error('REPLAY_MISMATCH')
    console.log(source.id, 'PASS', revisions, 'revisions, replay and disconnect')
  } catch (error) {
    console.error(source.id, 'FAIL', error instanceof Error && /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'CHECK_FAILED')
    process.exitCode = 1
  } finally {
    feed.stop()
    archive.close()
  }
}

const sources = externalOrderSources()
for (const source of sources) {
  if (source.unavailable) console.log(source.id, 'DISCONNECTED', source.unavailable)
  if (source.unavailable === 'INVALID_CONFIG') process.exitCode = 1
}
const connected = sources.filter(source => source.url)
if (!connected.length) console.log('SKIPPED live checks. No enabled and configured external sources.')
await Promise.all(connected.map(check))
