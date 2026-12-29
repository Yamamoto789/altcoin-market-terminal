import { profileArchive, sampleCapacity } from '../server/storage/capacity.ts'
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { DatabaseSync } from 'node:sqlite'

const databasePath = path.resolve(process.env.DATABASE_PATH ?? '.data/deleveraging-monitor.sqlite')
if (!existsSync(databasePath)) {
  console.error(`Backend profile skipped: database does not exist at ${databasePath}`)
  process.exitCode = 1
} else {
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    const scalar = (sql: string) => Number(Object.values(database.prepare(sql).get() ?? { value: 0 })[0])
    const existingTables = new Set((database.prepare(`
      SELECT name FROM sqlite_master WHERE type = 'table'
    `).all() as Array<{ name: string }>).map((row) => row.name))
    const tables = [
      'instruments', 'candles_15m', 'market_snapshots', 'stress_diagnostics',
      'events', 'event_snapshots', 'event_symbol_snapshots', 'market_structure_observations',
      'venue_health', 'opportunities', 'alert_events',
    ]
    const rowCounts = Object.fromEntries(tables.map((table) => [
      table, existingTables.has(table) ? scalar(`SELECT COUNT(*) FROM ${table}`) : null,
    ]))
    const queries = [
      ['latest candle', 'SELECT instrument_id, open_at, close FROM candles_15m ORDER BY close_at DESC LIMIT 100'],
      ['latest structure', 'SELECT * FROM market_structure_observations ORDER BY known_at DESC LIMIT 100'],
      ['latest venue health', 'SELECT * FROM venue_health ORDER BY observed_at DESC LIMIT 100'],
      ['latest opportunity', 'SELECT * FROM opportunities ORDER BY observed_at DESC LIMIT 100'],
    ] as const
    const queryTimingsMs = Object.fromEntries(queries.map(([name, sql]) => {
      const table = /FROM\s+([a-z0-9_]+)/i.exec(sql)?.[1]
      if (!table || !existingTables.has(table)) return [name, null]
      const statement = database.prepare(sql)
      const startedAt = performance.now()
      for (let iteration = 0; iteration < 100; iteration += 1) statement.all()
      return [name, Number((performance.now() - startedAt).toFixed(3))]
    }))
    const pageSize = scalar('PRAGMA page_size')
    const pageCount = scalar('PRAGMA page_count')
    const freePages = scalar('PRAGMA freelist_count')
    const memory = process.memoryUsage()
    console.log(JSON.stringify({
      measuredAt: new Date().toISOString(), databasePath,
      databaseBytes: statSync(databasePath).size,
      allocatedBytes: pageSize * pageCount,
      freeBytes: pageSize * freePages,
      capacity: sampleCapacity(databasePath),
      archive: existingTables.has('event_snapshots') ? profileArchive(database) : null,
      rowCounts,
      queryProfile: { iterationsPerQuery: 100, totalMs: queryTimingsMs },
      processMemoryBytes: { rss: memory.rss, heapUsed: memory.heapUsed, external: memory.external },
      note: 'Read-only local profile; no exchange request, research job, or write was performed.',
    }, null, 2))
  } finally {
    database.close()
  }
}
