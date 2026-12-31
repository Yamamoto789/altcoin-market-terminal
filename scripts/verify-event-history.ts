import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { mockRepository } from '../handoff/mock-repository.ts'
import type { UniverseCoverage } from '../handoff/types.ts'
import { registerRoutes } from '../server/api/routes.ts'
import { ModelNotReadyError, type SnapshotService } from '../server/services/snapshotService.ts'
import { StorageDatabase, createStorageRepositories } from '../server/storage/index.ts'

const directory = mkdtempSync(path.join(tmpdir(), 'deleveraging-event-history-'))
const databasePath = path.join(directory, 'history.sqlite')

try {
  const eventSnapshot = await mockRepository.getActiveEvent()
  const event = eventSnapshot.data!
  const [overview, rotation, map, detail] = await Promise.all([
    mockRepository.getOverview(event.id),
    mockRepository.queryRotation({ eventId: event.id }),
    mockRepository.getMarketMap(),
    mockRepository.getSymbolDetail(event.id, 'ACEUSDT'),
  ])
  const coverage: UniverseCoverage = rotation.coverage ?? { requested: rotation.data.universeSize, computed: rotation.data.universeSize, excluded: [] }

  const first = new StorageDatabase({ path: databasePath, busyTimeoutMs: 1_000 })
  const repositories = createStorageRepositories(first)
  repositories.events.upsert({
    id: event.id, eventOnsetAt: event.eventOnsetAt, eventDetectedAt: event.eventDetectedAt,
    stressPeakAt: event.stressPeakAt, status: event.status, coverage,
    stressDiagnostics: { detectionKnownAt: event.eventDetectedAt }, anchors: {}, payload: event,
    createdAt: event.eventDetectedAt, updatedAt: eventSnapshot.computedAt,
    closedAt: event.closedAt,
  })
  repositories.eventSnapshots.save(event.id, 'OVERVIEW', overview.computedAt, overview.data, coverage)
  repositories.eventSnapshots.save(event.id, 'ROTATION', rotation.computedAt, rotation.data.rows, coverage)
  repositories.eventSnapshots.save(event.id, 'MARKET_MAP', map.computedAt, map.data, coverage)
  repositories.eventSymbols.saveMany(event.id, detail.computedAt, [{ symbol: 'ACEUSDT', payload: detail.data }], coverage)
  first.close()

  const reopened = new StorageDatabase({ path: databasePath, busyTimeoutMs: 1_000 })
  const persisted = createStorageRepositories(reopened)
  let publishedAt = eventSnapshot.computedAt
  const service = {
    isInitialized: () => true,
    getActiveEvent: () => null,
    getSnapshot: () => { throw new ModelNotReadyError() },
    status: () => ({ computedAt: publishedAt }),
  } as unknown as SnapshotService
  const app = Fastify({ logger: false })
  await registerRoutes(app, service, persisted)
  assert.equal((await app.inject({ url: '/api/version' })).json().schemaVersion, reopened.schemaVersion)

  const list = await app.inject({ method: 'GET', url: '/api/events' })
  assert.equal(list.statusCode, 200)
  assert.equal(list.json().data[0].id, event.id)

  const eventResponse = await app.inject({ method: 'GET', url: `/api/events/${event.id}` })
  assert.equal(eventResponse.statusCode, 200)
  assert.equal(eventResponse.json().data.eventDetectedAt, event.eventDetectedAt)

  const overviewResponse = await app.inject({ method: 'GET', url: `/api/events/${event.id}/overview` })
  assert.equal(overviewResponse.statusCode, 200)
  assert.equal(overviewResponse.json().data.event.id, event.id)

  const rotationResponse = await app.inject({ method: 'GET', url: `/api/events/${event.id}/rotation` })
  assert.equal(rotationResponse.statusCode, 200)
  assert(rotationResponse.json().data.rows.length > 0)

  assert.equal((await app.inject({ url: '/api/events/missing/fib' })).statusCode, 404)
  const study = (await app.inject({ url: `/api/events/${event.id}/fib` })).json()
  assert.equal(study.data.eventId, event.id)
  assert.equal(study.data.requested, rotation.data.rows.length)
  assert.ok(study.data.paths.length <= 1, 'do not substitute current history for missing archived candles')
  assert.equal(study.computedAt, rotation.computedAt)

  const path = `/api/events/${event.id}/structure`
  assert.equal((await app.inject({ url: '/api/events/missing/structure' })).statusCode, 404)
  assert.equal((await app.inject({ url: path })).json().data, null)
  const barCloseAt = eventSnapshot.computedAt
  const archive = { barCloseAt, capturedAt: barCloseAt + 1000, rows: [{ symbol: 'ACEUSDT' }] }
  persisted.eventSnapshots.save(event.id, 'STRUCTURE', barCloseAt - 1, archive, coverage)
  assert.equal((await app.inject({ url: path })).json().data, null)
  persisted.eventSnapshots.save(event.id, 'STRUCTURE', barCloseAt, archive, coverage)
  const previous = persisted.events.get(event.id)!
  // Supersession changes the event metadata without publishing a new rotation.
  persisted.events.upsert({ ...previous, status: 'CLOSED', closedAt: barCloseAt + 60_000, updatedAt: barCloseAt + 60_000 })
  const structureResponse = await app.inject({ url: path })
  assert.equal(structureResponse.statusCode, 200)
  assert.deepEqual(structureResponse.json().data, archive)

  const filteredResponse = await app.inject({
    method: 'POST', url: `/api/events/${event.id}/rotation`,
    payload: { eventId: event.id, search: 'ACE' },
  })
  assert.equal(filteredResponse.statusCode, 200)
  assert.deepEqual(filteredResponse.json().data.rows.map((row: { symbol: string }) => row.symbol), ['ACEUSDT'])

  for (const payload of [{ quickFilter: 'toString' }, { search: 1 }, { limit: -1 }, { emaState: 'BROKEN' }]) {
    assert.equal((await app.inject({ method: 'POST', url: `/api/events/${event.id}/rotation`, payload })).statusCode, 400)
  }
  const mapResponse = await app.inject({ method: 'GET', url: `/api/events/${event.id}/map?sector=AI` })
  assert.equal(mapResponse.statusCode, 200)
  assert(mapResponse.json().data.points.every((point: { symbol: string }) => point.symbol.endsWith('USDT')))

  assert.equal(mapResponse.json().data.quadrants.length, 4)
  const v2 = await app.inject({ url: `/api/events/${event.id}/map?view=2` })
  assert.equal(v2.json().data.quadrants.length, 6)
  assert.ok(v2.json().data.quadrants.every((q: object) => 'medianMomentumPct' in q))
  for (const view of ['1', '2']) {
    const empty = await app.inject({method:'POST',url:`/api/events/${event.id}/rotation?view=${view}`, payload:{search:'no-such-symbol'}})
    assert.equal(empty.json().data.summary.medianRecoveryPct, view === '2' ? null : 0)
  }
  const floor = 40_000_000
  const liquid = await app.inject({ method: 'GET', url: `/api/events/${event.id}/map?minLiquidityUsd=${floor}` })
  assert.equal(liquid.statusCode, 200)
  const expected = rotation.data.rows.filter(row => row.quoteVolume24h !== null && row.quoteVolume24h >= floor)
  assert.deepEqual(liquid.json().data.points.map((p: { symbol: string }) => p.symbol), expected.map(row => row.symbol))
  assert.equal(liquid.json().data.quadrants.reduce((n: number, row: { count: number }) => n + row.count, 0), expected.length)
  assert.equal((await app.inject({ method: 'GET', url: `/api/events/${event.id}/map?minLiquidityUsd=-1` })).statusCode, 400)
  const demo = await mockRepository.getMarketMap(event.id, 'All', floor)
  assert.deepEqual(demo.data.points.map(p => p.symbol).sort(), expected.map(row => row.symbol).sort())
  const detailResponse = await app.inject({ method: 'GET', url: `/api/events/${event.id}/symbols/aceusdt` })
  assert.equal(detailResponse.statusCode, 200)
  assert.equal(detailResponse.json().data.asset.symbol, 'ACEUSDT')

  const activeResponse = await app.inject({ method: 'GET', url: '/api/events/active' })
  assert.equal(activeResponse.statusCode, 200)
  assert.equal(activeResponse.json().data, null)
  publishedAt = Date.now() + 60_000
  assert.equal((await app.inject({ url: '/api/events/active' })).json().stale, true)

  await app.close()
  reopened.close()
  console.log('✓ durable event history and restart API contracts verified')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
