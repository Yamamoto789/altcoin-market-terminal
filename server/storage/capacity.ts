import { statfsSync, statSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'

export function sampleCapacity(path: string) {
  if (path === ':memory:') return null
  try {
    const fs = statfsSync(path)
    return {
      databaseBytes: statSync(path).size,
      walBytes: statSync(path + '-wal', { throwIfNoEntry: false })?.size ?? 0,
      availableBytes: fs.bavail * fs.bsize,
    }
  } catch {
    // An unreadable filesystem is not a zero-byte disk.
    return null
  }
}

// Full scans belong in the offline profiler only. Snapshot payloads are a
// subset of table pages. WAL may contain copies of those same pages.
export function profileArchive(db: DatabaseSync) {
  const objects = db.prepare(`
    SELECT s.type, s.tbl_name AS tableName, sum(d.pgsize) AS bytes
    FROM dbstat d JOIN sqlite_schema s ON s.name = d.name
    WHERE s.tbl_name IN ('events','event_snapshots','event_symbol_snapshots','market_structure_observations')
    GROUP BY s.type, s.tbl_name ORDER BY s.type, s.tbl_name
  `).all()
  const snapshots = db.prepare(`
    SELECT snapshot_kind AS kind, count(*) AS rows,
           sum(length(CAST(payload_json AS BLOB))) AS payloadBytes
    FROM event_snapshots GROUP BY snapshot_kind ORDER BY snapshot_kind
  `).all()
  return { objects, snapshots }
}
