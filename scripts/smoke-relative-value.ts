import { buildRelativeValueSnapshot } from '../server/domain/relativeValue.ts'
import { MultiVenueFeedManager } from '../server/venues/feedManager.ts'
import { FetchJsonTransport } from '../server/venues/http.ts'
import { createVenueAdapters } from '../server/venues/registry.ts'

const manager = new MultiVenueFeedManager(
  createVenueAdapters(new FetchJsonTransport({ timeoutMs: 15_000, retryLimit: 1 })),
  null,
  { trackedBases: ['BTC'], stream: { staleAfterMs: 20_000 } },
)

try {
  await manager.start()
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline && !manager.snapshot().venues.every((venue) => venue.health.state === 'CONNECTED')) {
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  const relative = buildRelativeValueSnapshot(manager.snapshot())
  const sameQuote = relative.comparisons.filter((comparison) => comparison.quoteA === comparison.quoteB && comparison.settleA === comparison.settleB)
  const result = {
    checkedAt: relative.computedAt,
    publicDataOnly: true,
    coverage: relative.coverage,
    fairValues: relative.fairValues,
    sameQuotePairs: sameQuote.map((comparison) => ({
      id: comparison.id,
      rawMidSpreadPct: comparison.rawMidSpreadPct,
      bestDirection: comparison.bestDirection,
      executableInputs: comparison.executableInputs,
      fundingDifferential: comparison.funding.differential,
      fundingWindowMismatch: comparison.funding.windowMismatch,
      quoteAgeMs: comparison.quoteAgeMs,
      quoteTimeSkewMs: comparison.quoteTimeSkewMs,
      quality: comparison.quality,
    })),
  }
  console.log(JSON.stringify(result, null, 2))
  if (relative.coverage.computedPairs !== 6) throw new Error(`expected six BTC venue pairs, got ${relative.coverage.computedPairs}`)
  if (sameQuote.length !== 3) throw new Error(`expected three USDT-settled pairs, got ${sameQuote.length}`)
  if (sameQuote.some((comparison) => comparison.bestDirection === null)) throw new Error('same-quote pair missing bid/ask direction')
  if (relative.coverage.executablePairs < 3) throw new Error(`expected at least three executable-input pairs, got ${relative.coverage.executablePairs}`)
} finally {
  manager.stop()
}
