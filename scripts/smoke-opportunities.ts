import { buildRelativeValueSnapshot } from '../server/domain/relativeValue.ts'
import { opportunityScannerConfigFromEnv, scanOpportunities } from '../server/domain/opportunityScanner.ts'
import { MultiVenueFeedManager } from '../server/venues/feedManager.ts'
import { FetchJsonTransport } from '../server/venues/http.ts'
import { createVenueAdapters } from '../server/venues/registry.ts'

const manager = new MultiVenueFeedManager(
  createVenueAdapters(new FetchJsonTransport({ timeoutMs: 15_000, retryLimit: 1 })), null,
  { trackedBases: ['BTC'], stream: { staleAfterMs: 20_000 } },
)

try {
  await manager.start()
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const snapshot = manager.snapshot()
    if (snapshot.venues.every(venue => venue.health.state === 'CONNECTED') && snapshot.feeds.length === 4
      && snapshot.feeds.every(feed => feed.l2?.state === 'LIVE')) break
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const feeds = manager.snapshot()
  if (feeds.feeds.length !== 4 || feeds.feeds.some(feed => feed.l2?.state !== 'LIVE' || !feed.depth)) {
    throw new Error('Incomplete BTC L2 synchronization ' + JSON.stringify(feeds.feeds.map(feed => feed.l2)))
  }
  const scan = scanOpportunities(buildRelativeValueSnapshot(feeds), feeds, opportunityScannerConfigFromEnv({}))
  console.log(JSON.stringify({
    checkedAt: scan.computedAt,
    publicDataOnly: true,
    feesConfigured: false,
    coverage: scan.coverage,
    crossExchange: scan.crossExchange.map((row) => ({
      id: row.id, classification: row.classification, direction: row.direction,
      grossEdgePct: row.grossEdgePct, feePct: row.feePct.total,
      expectedSlippagePct: row.expectedSlippagePct, netEdgePct: row.netEdgePct,
      availableDepth: row.availableDepth, riskFlags: row.riskFlags,
    })),
  }, null, 2))
  if (scan.coverage.crossExchange !== 6) throw new Error(`expected six BTC pairs, got ${scan.coverage.crossExchange}`)
  if (scan.crossExchange.some((row) => row.depth.length !== 6)) throw new Error('expected six bounded depth tiers per pair')
  if (scan.crossExchange.some((row) => row.classification !== 'THEORETICAL' || !row.riskFlags.includes('FEE_UNKNOWN'))) {
    throw new Error('unknown default fees must keep all live rows theoretical')
  }
} finally {
  manager.stop()
}
