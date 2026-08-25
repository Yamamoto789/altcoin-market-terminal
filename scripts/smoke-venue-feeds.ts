import { MultiVenueFeedManager } from '../server/venues/feedManager.ts'
import { FetchJsonTransport } from '../server/venues/http.ts'
import { createVenueAdapters } from '../server/venues/registry.ts'

const http = new FetchJsonTransport({ timeoutMs: 15_000, retryLimit: 1 })
const manager = new MultiVenueFeedManager(createVenueAdapters(http), null, {
  restPollMs: 60_000,
  trackedBases: ['BTC'],
  stream: { staleAfterMs: 20_000, heartbeatMs: 10_000, reconnectBaseMs: 500, reconnectMaxMs: 5_000 },
})

try {
  await manager.start()
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const snapshot = manager.snapshot()
    if (snapshot.venues.every((venue) => venue.health.state === 'CONNECTED') && snapshot.feeds.every((feed) => feed.topOfBook)) break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const snapshot = manager.snapshot()
  const result = snapshot.venues.map((venue) => {
    const feeds = snapshot.feeds.filter((feed) => feed.instrument.venue === venue.venue)
    return {
      venue: venue.venue,
      state: venue.health.state,
      error: venue.health.error,
      tracked: venue.instrumentsTracked,
      symbols: feeds.map((feed) => feed.instrument.venueSymbol),
      topOfBook: feeds.map((feed) => feed.topOfBook && ({
        bid: feed.topOfBook.bid, ask: feed.topOfBook.ask, observedAt: feed.topOfBook.observedAt,
      })),
      restLastSuccessfulAt: venue.restLastSuccessfulAt,
      streamLastMessageAt: venue.streamLastMessageAt,
    }
  })
  const failures = result.filter((venue) => venue.state !== 'CONNECTED' || venue.topOfBook.some((quote) => !quote))
  console.log(JSON.stringify({ checkedAt: snapshot.computedAt, publicDataOnly: true, venues: result }, null, 2))
  if (failures.length > 0) throw new Error(`live venue streams incomplete: ${failures.map((venue) => venue.venue).join(', ')}`)
} finally {
  manager.stop()
}
