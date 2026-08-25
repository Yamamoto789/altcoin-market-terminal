import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { registerRoutes } from '../server/api/routes.ts'
import { operationalRecord } from '../server/observability/operationalLog.ts'
import { OperationsService } from '../server/services/operationsService.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'

const record = operationalRecord('ERROR', 'request.failed', {
  apiKey: 'must-not-appear',
  nested: { authorization: 'Bearer must-not-appear', harmless: 'visible' },
  error: 'https://example.test/path?token=must-not-appear&symbol=BTC bearer must-not-appear',
}, 1_700_000_000_000)
const serialized = JSON.stringify(record)
assert.equal(serialized.includes('must-not-appear'), false)
assert.equal(serialized.includes('visible'), true)
assert.equal(record.at, '2023-11-14T22:13:20.000Z')

const service = {
  status: () => ({ ok: true, ready: true, universe: { discovered: 4, loaded: 4, failed: 0, requests: 10 } }),
  operationalStatus: () => ({ rebuilds: { attempts: 2, successes: 2, failures: 0, lastDurationMs: 15 }, storage: { writes: 8, writeFailures: 0 } }),
}
const feeds = {
  snapshot: () => ({ venues: [{ venue: 'BINANCE', health: { state: 'CONNECTED' } }] }),
  operationalStatus: () => ({ refreshCycles: 3, coverage: { venues: 1, discovered: 4, tracked: 1, feeds: 1 } }),
}
const transport = { status: () => [{ origin: 'https://example.test', circuit: 'CLOSED', consecutiveFailures: 0 }] }
const opportunities = { status: () => ({ computedAt: 1_700_000_000_000, operations: { calculations: { attempts: 5, successes: 5 } } }) }
const maintenance = { status: () => ({ attempts: 1, successes: 1, failures: 0 }) }
let now = 1_700_000_000_000
const operations = new OperationsService({ snapshot: service, venueFeeds: feeds, transport, opportunities, maintenance }, () => now)
now += 2_500
const snapshot = operations.snapshot()
assert.equal(snapshot.process.uptimeMs, 2_500)
assert.equal(snapshot.snapshot.operations.rebuilds.attempts, 2)
assert.equal(snapshot.collection.coverage.feeds, 1)
assert.equal(snapshot.requests[0].circuit, 'CLOSED')
assert.equal(snapshot.semantics.containsCredentials, false)
operations.beginShutdown('SIGTERM')
assert.equal(operations.snapshot().process.shutdownSignal, 'SIGTERM')

const app = Fastify()
await registerRoutes(app, service as unknown as SnapshotService, null, null, null, operations)
const response = await app.inject({ method: 'GET', url: '/api/system/operations' })
assert.equal(response.statusCode, 200)
assert.equal(response.json().process.shuttingDown, true)
await app.close()

console.log('Observability verification passed: structured redaction, bounded process/service telemetry, operations API, and shutdown state.')
