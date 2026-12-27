import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'
import { registerRoutes } from '../server/api/routes.ts'
import { evaluateAlertRules } from '../server/domain/alerts.ts'
import { ModelNotReadyError, type SnapshotService } from '../server/services/snapshotService.ts'
import { StorageDatabase, createStorageRepositories } from '../server/storage/index.ts'
import type { AlertRule } from '../server/storage/types.ts'

const at = 1_787_600_000_000
const rule = (id: string, type: AlertRule['type'], parameters: Record<string, unknown> = {}, symbol: string | null = 'BTCUSDT'): AlertRule => ({
  id, type, enabled: true, symbol, venue: null, parameters, createdAt: at - 1, updatedAt: at - 1,
})

const rules: AlertRule[] = [
  rule('stress', 'MARKET_STRESS_EVENT_DETECTED', {}, null),
  rule('ema', 'SYMBOL_CROSSES_EMA200', { direction: 'ABOVE' }),
  rule('recovery', 'SYMBOL_RECOVERY_THRESHOLD', { recoveryPctGte: 80 }),
  rule('watchlist', 'WATCHLIST_CONDITION', { condition: 'ENTER' }),
  rule('funding', 'FUNDING_EXTREME', { absoluteRateGte: 0.01 }),
  rule('oi', 'OI_REGIME_CHANGE', { absoluteChangePctGte: 5 }),
  rule('opportunity', 'CROSS_EXCHANGE_OPPORTUNITY', { netEdgePctGte: 0.2 }),
]
const context = {
  evaluatedAt: at, activeEventId: 'EVT-1', previousActiveEventId: null,
  marketStressActive: true, previousMarketStressActive: false,
  symbols: [{ symbol: 'BTCUSDT', aboveEma200: true, recoveryPct: 82, inWatchlist: true, fundingRate: -0.02, oiChangePct: 6, venue: 'BINANCE' as const }],
  previousSymbols: [{ symbol: 'BTCUSDT', aboveEma200: false, recoveryPct: 70, inWatchlist: false, fundingRate: -0.005, oiChangePct: 1, venue: 'BINANCE' as const }],
  opportunities: [{ id: 'OPP-1', symbol: 'BTCUSDT', venueA: 'BINANCE' as const, venueB: 'OKX' as const, netEdgePct: 0.3, actionable: true }],
}
const evaluated = evaluateAlertRules(rules, context)
assert.equal(evaluated.length, 7)
assert.equal(new Set(evaluated.map((event) => event.id)).size, 7)
assert.deepEqual(evaluateAlertRules(rules, context).map((event) => event.id), evaluated.map((event) => event.id))
assert.equal(evaluateAlertRules([rules.at(-1)!], {
  ...context,
  previousOpportunities: [{ ...context.opportunities[0], netEdgePct: 0.25 }],
}).length, 0, 'opportunity alert should trigger on threshold crossing, not every refresh')
assert.equal(evaluateAlertRules([rules.at(-1)!], {
  ...context,
  opportunities: [{ ...context.opportunities[0], actionable: false }],
}).length, 0, 'theoretical opportunity should not alert by default')

assert.equal(evaluateAlertRules(rules, {
  ...context, previousActiveEventId: 'EVT-1', previousSymbols: context.symbols,
  previousOpportunities: context.opportunities,
}).length, 0, 'persistent stress, funding and OI must not re-fire')
assert.equal(evaluateAlertRules([rules.at(-1)!], {
  ...context, previousOpportunities: [{ ...context.opportunities[0], actionable: false }],
}).length, 1, 'first actionable quote after theoretical edge')
assert.equal(evaluateAlertRules([{ ...rules.at(-1)!, venue: 'BYBIT' }], context).length, 0)
const directory = mkdtempSync(path.join(tmpdir(), 'deleveraging-alerts-'))
try {
  const database = new StorageDatabase({ path: path.join(directory, 'alerts.sqlite'), busyTimeoutMs: 1_000 })
  const repositories = createStorageRepositories(database)
  const service = {
    isInitialized: () => true,
    getActiveEvent: () => null,
    getSnapshot: () => { throw new ModelNotReadyError() },
    status: () => ({ computedAt: at }),
  } as unknown as SnapshotService
  const app = Fastify({ logger: false })
  await registerRoutes(app, service, repositories)

  const create = await app.inject({
    method: 'POST', url: '/api/alerts/rules',
    payload: { type: 'WATCHLIST_CONDITION', symbol: 'btcusdt', parameters: { condition: 'ENTER' } },
  })
  assert.equal(create.statusCode, 201)
  const ruleId = create.json().data.id as string
  assert.equal(create.json().data.symbol, 'BTCUSDT')

  const update = await app.inject({
    method: 'PUT', url: `/api/alerts/rules/${ruleId}`,
    payload: { parameters: { condition: 'ENTER', note: 'fixture' } },
  })
  assert.equal(update.statusCode, 200)
  assert.equal(update.json().data.parameters.note, 'fixture')

  const watchlist = await app.inject({ method: 'PUT', url: '/api/watchlist', payload: ['btcusdt'] })
  assert.equal(watchlist.statusCode, 204)
  const events = await app.inject({ method: 'GET', url: '/api/alerts/events?status=TRIGGERED' })
  assert.equal(events.statusCode, 200)
  assert.equal(events.json().data.length, 1)
  const eventId = events.json().data[0].id as string

  const acknowledge = await app.inject({ method: 'POST', url: `/api/alerts/events/${eventId}/acknowledge` })
  assert.equal(acknowledge.statusCode, 200)
  assert.equal(acknowledge.json().data.status, 'ACKNOWLEDGED')
  assert.equal(typeof acknowledge.json().data.acknowledgedAt, 'number')

  const remove = await app.inject({ method: 'DELETE', url: `/api/alerts/rules/${ruleId}` })
  assert.equal(remove.statusCode, 204)
  assert.equal(repositories.alerts.listEvents()[0]?.ruleId, null)

  const invalid = await app.inject({ method: 'POST', url: '/api/alerts/rules', payload: { type: 'UNKNOWN' } })
  assert.equal(invalid.statusCode, 400)

  for (const payload of [
    { type: 'WATCHLIST_CONDITION', symbol: 42 },
    { type: 'WATCHLIST_CONDITION', enabled: 'false' },
    { type: 'FUNDING_EXTREME', parameters: { absoluteRateGte: -1 } },
    { type: 'SYMBOL_RECOVERY_THRESHOLD', parameters: { recoveryPctGte: '1' } },
    { type: 'OI_REGIME_CHANGE', venue: 'invalid', parameters: { absoluteChangePctGte: 1 } },
  ]) assert.equal((await app.inject({ method: 'POST', url: '/api/alerts/rules', payload })).statusCode, 400)
  for (const url of ['/api/events?limit=NaN', '/api/alerts/events?limit=-2', '/api/alerts/events?status=no']) {
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 400)
  }
  await Promise.all(['ethusdt', 'solusdt'].map(symbol => app.inject({ method: 'PUT', url: `/api/watchlist/${symbol}` })))
  const removed = await app.inject({ method: 'DELETE', url: '/api/watchlist/btcusdt' })
  assert.deepEqual(removed.json().data.sort(), ['ETHUSDT', 'SOLUSDT'])
  assert.equal((await app.inject({ method: 'PUT', url: '/api/watchlist', payload: [123] })).statusCode, 400)
  await app.close()
  database.close()
  console.log('✓ alert rules, crossings, CRUD, watchlist triggers, and acknowledgement verified')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
