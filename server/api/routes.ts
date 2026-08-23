import type { FastifyInstance, FastifyReply } from 'fastify'
import type { RotationQuery, Sector, Snapshot } from '../../handoff/types.ts'
import { buildMarketMap, filterRotation } from '../domain/aggregates.ts'
import { ModelNotReadyError, type SnapshotService } from '../services/snapshotService.ts'
import type { StorageRepositories } from '../storage/types.ts'

const staleAfterMs = 20 * 60_000

function wrap<T>(data: T, computedAt: number, coverage?: ReturnType<SnapshotService['getSnapshot']>['coverage']): Snapshot<T> {
  return { data, computedAt, stale: Date.now() - computedAt > staleAfterMs, ...(coverage ? { coverage } : {}) }
}

function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof ModelNotReadyError) return reply.code(503).send({ error: { code: error.code, message: error.message } })
  const message = error instanceof Error ? error.message : String(error)
  return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message } })
}

export async function registerRoutes(app: FastifyInstance, service: SnapshotService, storage: StorageRepositories | null = null) {
  let watchlist: string[] = []
  app.get('/api/health', async () => service.status())
  app.get('/api/market/status', async (_request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      return wrap(snapshot.status, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/market/breadth', async (_request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      return wrap(snapshot.breadth, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Querystring: { search?: string; limit?: string; offset?: string } }>('/api/market/symbols', async (request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      const search = request.query.search?.trim().toUpperCase() ?? ''
      const matched = search ? snapshot.symbols.filter((symbol) => symbol.symbol.includes(search) || symbol.base.includes(search)) : snapshot.symbols
      const offset = Math.max(0, Number(request.query.offset ?? 0))
      const limit = Math.max(0, Math.min(1_000, Number(request.query.limit ?? matched.length)))
      return wrap({ rows: matched.slice(offset, offset + limit), matched: matched.length, universeSize: snapshot.status.universeSize }, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { symbol: string } }>('/api/market/symbols/:symbol', async (request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      const symbol = snapshot.symbols.find((candidate) => candidate.symbol === request.params.symbol.toUpperCase())
      if (!symbol) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'Symbol is not in the current computed market universe.' } })
      return wrap(symbol, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/market/stress', async (_request, reply) => {
    try {
      const snapshot = service.getMarketSnapshot()
      return wrap(snapshot.stress, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/events/active', async (_request, reply) => {
    if (!service.isInitialized()) return reply.code(503).send({ error: { code: 'MODEL_NOT_READY', message: 'The model is starting.' } })
    const active = service.getActiveEvent()
    const status = service.status()
    return wrap(active, status.computedAt ?? Date.now())
  })
  app.get<{ Querystring: { limit?: string } }>('/api/events', async (request, reply) => {
    try {
      const snapshot = service.getSnapshot()
      const limit = Math.max(0, Number(request.query.limit ?? 20))
      return wrap([snapshot.event].slice(0, limit), snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string } }>('/api/events/:id/overview', async (request, reply) => {
    try {
      const snapshot = service.getSnapshot()
      if (request.params.id !== snapshot.event.id) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event.' } })
      return wrap(snapshot.overview, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.post<{ Params: { id: string }; Body: RotationQuery }>('/api/events/:id/rotation', async (request, reply) => {
    try {
      const snapshot = service.getSnapshot()
      if (request.params.id !== snapshot.event.id) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event.' } })
      return wrap(filterRotation(snapshot.assets, { ...(request.body ?? {}), eventId: request.params.id }), snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string; symbol: string } }>('/api/events/:id/symbols/:symbol', async (request, reply) => {
    try {
      const snapshot = service.getSnapshot()
      if (request.params.id !== snapshot.event.id) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event.' } })
      const detail = snapshot.details.get(request.params.symbol.toUpperCase())
      if (!detail) return reply.code(404).send({ error: { code: 'SYMBOL_NOT_FOUND', message: 'Symbol is not in the computed event universe.' } })
      return wrap(detail, snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get<{ Params: { id: string }; Querystring: { sector?: Sector | 'All' } }>('/api/events/:id/map', async (request, reply) => {
    try {
      const snapshot = service.getSnapshot()
      if (request.params.id !== snapshot.event.id) return reply.code(404).send({ error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event.' } })
      const sector = request.query.sector
      if (!sector || sector === 'All') return wrap(snapshot.marketMap, snapshot.computedAt, snapshot.coverage)
      return wrap(buildMarketMap(snapshot.assets.filter((asset) => asset.sector === sector)), snapshot.computedAt, snapshot.coverage)
    } catch (error) { return sendError(reply, error) }
  })
  app.get('/api/watchlist', async () => wrap(storage?.watchlists.get() ?? watchlist, Date.now()))
  app.put<{ Body: { symbols?: string[] } | string[] }>('/api/watchlist', async (request, reply) => {
    const symbols = Array.isArray(request.body) ? request.body : request.body?.symbols
    if (!Array.isArray(symbols)) return reply.code(400).send({ error: { code: 'INVALID_BODY', message: 'Expected a symbol array.' } })
    watchlist = storage?.watchlists.set(symbols.map(String)) ?? [...new Set(symbols.map((symbol) => String(symbol).toUpperCase()))]
    return reply.code(204).send()
  })
  app.get('/api/arbitrage/:kind', async (_request, reply) => reply.code(501).send({ error: { code: 'NOT_IMPLEMENTED', message: 'Arbitrage is outside the Recovery MVP.' } }))
}
