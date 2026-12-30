import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
import type { OrderArchive } from '../storage/orderArchive.ts'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { DepthArchive, PlaybackQuery } from '../storage/depthArchive.ts'
import type { RawOrderStream } from '../venues/l3Stream.ts'

const compress = promisify(gzip)
const wrap = <T>(data: T) => ({ data, computedAt: Date.now(), stale: false })
const invalid = (reply: FastifyReply) => reply.code(400).send({ error: { code: 'INVALID_BOOK_QUERY', message: 'Invalid instrument or cursor.' } })
type Query = { Querystring: Record<string, string> }

export function registerBookRoutes(app: FastifyInstance, archive: DepthArchive | null, feeds: RawOrderStream[], orders: OrderArchive | null = null) {
  app.get<Query>('/api/venues/l3', ({ query }, reply) => {
    const symbols = feeds.map(feed => feed.symbol)
    const sources = feeds.map(f => f.status())
    const fallback = feeds.find(f => f.available)?.symbol ?? symbols[0]
    const feed = feeds.find(f => f.symbol === (query.symbol ?? fallback))
    if (query.symbol !== undefined && !feed) return invalid(reply)
    return wrap({ symbols, sources, book: feed?.snapshot() ?? null })
  })

  historyRoutes(app, '/api/venues', archive, 256)
  historyRoutes(app, '/api/venues/l3', orders, 64)
}

function historyRoutes(app: FastifyInstance, path: string, archive: DepthArchive | OrderArchive | null, max: number) {
  app.get(path + '/history', () => wrap(archive?.status() ?? { state: 'UNAVAILABLE', instruments: [], maxMiB: 0 }))
  app.get<Query>(path + '/replay', async ({ query, headers }, reply) => {
    if (!archive) return reply.code(503).send({ error: { code: 'NO_ARCHIVE', message: 'Book history unavailable.' } })
    const instrument = query.instrument
    if (typeof instrument !== 'string' || !instrument || instrument.length > 256) return invalid(reply)
    const options: PlaybackQuery = {}
    for (const key of Object.keys(query)) {
      if (key === 'instrument') continue
      if (key !== 'at' && key !== 'after' && key !== 'before' && key !== 'limit' && key !== 'end') return invalid(reply)
      const value = query[key]
      if (typeof value !== 'string' || !/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return invalid(reply)
      options[key] = Number(value)
    }
    if ([options.at, options.after, options.before].filter(n => n !== undefined).length > 1
      || (options.limit !== undefined && (options.limit < 1 || options.limit > max))) return invalid(reply)
    const range = archive.ranges().find(row => row.id === instrument)
    if (!range) return invalid(reply)
    if ((options.after !== undefined && options.after < range.firstId)
        || (options.end !== undefined && options.end < range.firstId)) {
      return reply.code(410).send({ error: { code: 'EXPIRED_CURSOR', message: 'Recording expired. Reload history.' } })
    }
    options.limit ??= Math.min(max, 128)
    const result = wrap({ instrument, frames: archive.page(instrument, options) })
    // Adjacent reconstructed books repeat most rows. Compress off the event
    // loop when the browser accepts gzip, keeping the wire contract unchanged.
    reply.header('Vary', 'Accept-Encoding').header('Cache-Control', 'no-store')
    if (result.data.frames.length > 1 && headers['accept-encoding']?.split(',').some(value => value.trim() === 'gzip')) {
      const body = await compress(JSON.stringify(result), { level: 1 })
      return reply.type('application/json').header('Content-Encoding', 'gzip').send(body)
    }
    return result
  })
}
