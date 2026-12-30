import { DatabaseSync } from 'node:sqlite'
import type { DepthRecorder } from '../venues/l2Stream.ts'
import type { NormalizedDepth, NormalizedInstrument } from '../venues/types.ts'
import { sampleCapacity } from './capacity.ts'

type Pending = { instrument: NormalizedInstrument; at: number; depth: NormalizedDepth | null }
type Row = { id: number; at: number; knownAt: number | null; sequence: string | null; levels: Uint8Array | null }
type Range = { id: string; unit: string; first: number; last: number; firstId: number; lastId: number }
export type PlaybackQuery = { at?: number; after?: number; before?: number; end?: number; limit?: number }

// Independent frames make every retained row seekable after eviction. Two
// counts followed by (price, absolute quantity) Float64 pairs, bids first.
function encode({ bids, asks }: NormalizedDepth) {
  const data = Buffer.alloc(4 + (bids.length + asks.length) * 16)
  data.writeUInt16LE(bids.length)
  data.writeUInt16LE(asks.length, 2)
  let offset = 4
  for (const side of [bids, asks]) for (const { price, quantity } of side) {
    offset = data.writeDoubleLE(price, offset)
    offset = data.writeDoubleLE(quantity, offset)
  }
  return data
}

function decode({ id, at, knownAt, sequence, levels }: Row) {
  if (!levels || knownAt === null) return { id, at, depth: null }
  const data = Buffer.from(levels.buffer, levels.byteOffset, levels.byteLength)
  const bids = data.readUInt16LE(), asks = data.readUInt16LE(2)
  if (!bids || !asks || levels.length !== 4 + (bids + asks) * 16) throw Error('Invalid L2 frame')
  let offset = 4
  function side(count: number) {
    return Array.from({ length: count }, () => {
      const price = data.readDoubleLE(offset), quantity = data.readDoubleLE(offset + 8)
      offset += 16
      return { price, quantity }
    })
  }
  return { id, at, depth: { knownAt, sequence, bids: side(bids), asks: side(asks) } }
}

export class DepthArchive {
  private readonly db: DatabaseSync
  private readonly path: string
  private readonly timer: ReturnType<typeof setInterval>
  private readonly maxPages: number
  private readonly pending: Pending[] = []
  private readonly last = new Map<string, number>()
  private nextSpaceCheck = 0
  private error: 'LOW_SPACE' | 'WRITE_FAILED' | null = null
  private readonly reserve: number
  readonly maxMiB: number
  readonly enabled: boolean

  constructor(path: string, enabled = true, maxMiB = 256, reserve = 2 * 1024 ** 3) {
    this.reserve = reserve
    this.path = path
    this.enabled = enabled
    this.maxMiB = Number.isInteger(maxMiB) && maxMiB >= 4 && maxMiB <= 16384 ? maxMiB : 256
    const db = this.db = new DatabaseSync(path)
    try {
      db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA wal_autocheckpoint=256;
        PRAGMA journal_size_limit=4194304; PRAGMA busy_timeout=50;
        CREATE TABLE IF NOT EXISTS instruments (id TEXT PRIMARY KEY, unit TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS frames (
          id INTEGER PRIMARY KEY AUTOINCREMENT, instrument TEXT NOT NULL, at INTEGER NOT NULL,
          knownAt INTEGER, sequence TEXT, levels BLOB
        );
        CREATE INDEX IF NOT EXISTS timeline ON frames(instrument, at);
        CREATE INDEX IF NOT EXISTS cursor ON frames(instrument, id);`)
      this.maxPages = Math.floor(this.maxMiB * 1048576 / this.pragma('page_size'))
      db.exec('PRAGMA max_page_count=' + this.maxPages)
      // A previous process may have died before emitting disconnect markers.
      if (enabled) {
        db.exec(`INSERT INTO frames(instrument, at)
          SELECT instrument, at FROM frames WHERE id IN
          (SELECT (SELECT max(id) FROM frames WHERE instrument=i.id) FROM instruments i)
          AND levels IS NOT NULL`)
      }
      for (const range of this.ranges()) this.last.set(range.id, range.last)
      this.timer = setInterval(() => this.flush(), 250).unref()
    } catch (error) { db.close(); throw error }
  }

  private pragma(name: string) {
    return Number(this.db.prepare('PRAGMA ' + name).get()![name])
  }

  readonly record: DepthRecorder = (instrument, at, depth) => {
    if (!this.enabled || this.error) return
    // ID breaks ties within one millisecond, even across a host clock correction.
    at = Math.max(at, this.last.get(instrument.id) ?? 0)
    this.last.set(instrument.id, at)
    this.pending.push({ instrument, at, depth })
    if (this.pending.length >= 128) this.flush()
  }

  flush() {
    if (!this.pending.length) return
    const db = this.db
    try {
      if (Date.now() >= this.nextSpaceCheck) {
        this.nextSpaceCheck = Date.now() + 10_000
        if (this.path !== ':memory:' && (sampleCapacity(this.path)?.availableBytes ?? 0) < this.reserve) {
          this.error = 'LOW_SPACE'
          return
        }
      }
      db.exec('BEGIN IMMEDIATE')
      if (this.pragma('page_count') - this.pragma('freelist_count') > this.maxPages * 0.90) {
        db.exec('DELETE FROM frames WHERE id IN (SELECT id FROM frames ORDER BY id LIMIT 1024)')
        db.exec('DELETE FROM instruments WHERE NOT EXISTS (SELECT 1 FROM frames WHERE instrument=instruments.id)')
      }
      const add = db.prepare('INSERT OR IGNORE INTO instruments VALUES (?,?)')
      const frame = db.prepare('INSERT INTO frames(instrument,at,knownAt,sequence,levels) VALUES(?,?,?,?,?)')
      for (const { instrument, at, depth } of this.pending) {
        add.run(instrument.id, instrument.quantityUnit === 'CONTRACTS' ? 'CONTRACTS'
          : instrument.quantityUnit === 'BASE' ? instrument.base : instrument.quote)
        frame.run(instrument.id, at, depth?.knownAt ?? null, depth?.sequence ?? null, depth ? encode(depth) : null)
      }
      db.exec('COMMIT')
    } catch {
      this.error = 'WRITE_FAILED'
      if (db.isTransaction) db.exec('ROLLBACK')
    } finally { this.pending.length = 0 }
  }

  ranges() {
    return this.db.prepare(`SELECT id, unit,
      (SELECT min(at) FROM frames WHERE instrument=i.id) AS first,
      (SELECT max(at) FROM frames WHERE instrument=i.id) AS last,
      (SELECT min(id) FROM frames WHERE instrument=i.id) AS firstId,
      (SELECT max(id) FROM frames WHERE instrument=i.id) AS lastId
      FROM instruments i ORDER BY id`).all() as Range[]
  }

  status() {
    return { state: this.error ?? (this.enabled ? 'RECORDING' : 'DISABLED'),
      maxMiB: this.maxMiB, instruments: this.ranges() }
  }

  page(instrument: string, query: PlaybackQuery) {
    const { at, after, before, limit = 128, end = Number.MAX_SAFE_INTEGER } = query
    const db = this.db
    const pivot = at === undefined ? undefined : db.prepare(`SELECT id FROM frames
      WHERE instrument=? AND at<=? AND id<=? ORDER BY at DESC,id DESC LIMIT 1`).get(instrument, at, end)
    if (at !== undefined && !pivot) return []
    const rows = before !== undefined
      ? db.prepare('SELECT * FROM frames WHERE instrument=? AND id<? AND id<=? ORDER BY id DESC LIMIT ?')
        .all(instrument, before, end, limit).reverse()
      : db.prepare('SELECT * FROM frames WHERE instrument=? AND id>? AND id<=? ORDER BY id LIMIT ?')
        .all(instrument, pivot ? Number(pivot.id) - 1 : after ?? 0, end, limit)
    return (rows as Row[]).map(decode)
  }

  close() {
    clearInterval(this.timer)
    this.flush()
    this.db.close()
  }
}
