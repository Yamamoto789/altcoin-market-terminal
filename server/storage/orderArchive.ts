import { DatabaseSync } from 'node:sqlite'
import { createL3Book, type Order } from '../compute/l3Book.ts'
import { sampleCapacity } from './capacity.ts'
import type { PlaybackQuery } from './depthArchive.ts'

type Orders = { bids: Order[]; asks: Order[] }
/** `update` is an accepted snapshot or one accepted change, null a disconnect. `read` returns the book after it. */
export type OrderRecorder = (symbol: string, at: number, sequence: number,
  update: { snapshot: boolean; orders: Order[] } | null, read: () => Orders) => void

type Pending = { symbol: string; at: number; sequence: number; change: Buffer | null; book: Buffer | null }
type Row = { id: number; at: number; sequence: number | null; change: Uint8Array | null; book: Uint8Array | null }
type Range = { id: string; unit: string; first: number; last: number; firstId: number; lastId: number }
type Frame = { id: number; at: number; sequence: number | null; kind: 'snapshot' | 'update' | 'gap'; change: Order | null; orders: Orders | null }

const CAPACITY = 512
const VISIBLE = 100
/** Frames per checkpoint, which bounds the replay before any seek. */
const INTERVAL = 256
const ORDER_BYTES = 24
const BATCH_BYTES = 256 * 1024
// Snapshots, periodic checkpoints and gaps. Replay can start at each of them.
const BOUNDARY = '(change IS NULL OR book IS NOT NULL)'

// u64 ID, price and quantity. The sign bit of the quantity marks an ask, even
// for a zero, which deletes the order.
function encode(orders: Order[]) {
  const data = Buffer.alloc(orders.length * ORDER_BYTES)
  let offset = 0
  for (const { id, side, price, quantity } of orders) {
    offset = data.writeBigUInt64LE(BigInt(id), offset)
    offset = data.writeDoubleLE(price, offset)
    offset = data.writeDoubleLE(Math.abs(quantity) * (side === 'ask' ? -1 : 1), offset)
  }
  return data
}

function decode(bytes: Uint8Array) {
  if (!bytes.length || bytes.length % ORDER_BYTES) throw Error('Invalid L3 frame')
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Array.from({ length: data.length / ORDER_BYTES }, (_, i): Order => {
    const offset = i * ORDER_BYTES, quantity = data.readDoubleLE(offset + 16)
    return { id: String(data.readBigUInt64LE(offset)), side: quantity < 0 || Object.is(quantity, -0) ? 'ask' : 'bid',
      price: data.readDoubleLE(offset + 8), quantity: Math.abs(quantity) }
  })
}

export class OrderArchive {
  private readonly db: DatabaseSync
  private readonly path: string
  private readonly timer: ReturnType<typeof setInterval>
  private readonly maxPages: number
  private readonly reserve: number
  private readonly replay = createL3Book(CAPACITY)
  private readonly pending: Pending[] = []
  private pendingBytes = 0
  private readonly last = new Map<string, number>()
  /** Frames since the last checkpoint. Symbols without an entry need a new one. */
  private readonly chains = new Map<string, number>()
  private nextSpaceCheck = 0
  private error: 'LOW_SPACE' | 'WRITE_FAILED' | null = null
  readonly maxMiB: number
  readonly enabled: boolean

  constructor(path: string, enabled = true, maxMiB = 256, reserve = 2 * 1024 ** 3) {
    this.reserve = reserve
    this.path = path
    this.enabled = enabled
    this.maxMiB = Number.isInteger(maxMiB) && maxMiB >= 4 && maxMiB <= 16384 ? maxMiB : 256
    const db = this.db = new DatabaseSync(path)
    try {
      // Rowids are the last column of every index, so `cursor` also orders by ID.
      db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA wal_autocheckpoint=256;
        PRAGMA journal_size_limit=4194304; PRAGMA busy_timeout=50;
        CREATE TABLE IF NOT EXISTS instruments (id INTEGER PRIMARY KEY, symbol TEXT NOT NULL UNIQUE);
        CREATE TABLE IF NOT EXISTS frames (
          id INTEGER PRIMARY KEY AUTOINCREMENT, instrument INTEGER NOT NULL, at INTEGER NOT NULL,
          sequence INTEGER, change BLOB, book BLOB
        );
        CREATE INDEX IF NOT EXISTS cursor ON frames(instrument);
        CREATE INDEX IF NOT EXISTS boundaries ON frames(instrument, at) WHERE ${BOUNDARY};`)
      this.maxPages = Math.floor(this.maxMiB * 1048576 / this.pragma('page_size'))
      db.exec('PRAGMA max_page_count=' + this.maxPages)
      // A previous process may have died before emitting disconnect markers.
      if (enabled) {
        db.exec(`INSERT INTO frames(instrument, at)
          SELECT instrument, at FROM frames WHERE id IN
          (SELECT (SELECT max(id) FROM frames WHERE instrument=i.id) FROM instruments i)
          AND (change IS NOT NULL OR book IS NOT NULL)`)
      }
      for (const range of this.ranges()) this.last.set(range.id, range.last)
      this.timer = setInterval(() => this.flush(), 250).unref()
    } catch (error) { db.close(); throw error }
  }

  private pragma(name: string) {
    return Number(this.db.prepare('PRAGMA ' + name).get()![name])
  }

  readonly record: OrderRecorder = (symbol, at, sequence, update, read) => {
    if (!this.enabled || this.error) return
    const chain = this.chains.get(symbol)
    let change: Buffer | null = null, book: Buffer | null = null
    try {
      if (update && !update.snapshot) change = encode(update.orders)
      if (update && (update.snapshot || chain === undefined || chain >= INTERVAL)) {
        const { bids, asks } = read()
        book = encode([...bids, ...asks])
      }
    } catch {
      // The live feed must survive a recorder fault. History shows a gap.
      change = book = null
    }
    const gap = !change && !book
    // Failed reconnects would only repeat the gap.
    if (gap && chain === undefined) return
    if (gap) this.chains.delete(symbol)
    else this.chains.set(symbol, book ? 1 : chain! + 1)
    // ID breaks ties within one millisecond, even across a host clock correction.
    at = Math.max(at, this.last.get(symbol) ?? 0)
    this.last.set(symbol, at)
    this.pending.push({ symbol, at, sequence, change, book })
    this.pendingBytes += book?.length ?? 0
    if (this.pending.length >= 128 || this.pendingBytes >= BATCH_BYTES) this.flush()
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
      const add = db.prepare('INSERT OR IGNORE INTO instruments(symbol) VALUES(?)')
      const frame = db.prepare(`INSERT INTO frames(instrument,at,sequence,change,book)
        SELECT id,?,?,?,? FROM instruments WHERE symbol=?`)
      for (const { symbol, at, sequence, change, book } of this.pending) {
        add.run(symbol)
        frame.run(at, sequence, change, book, symbol)
      }
      this.evict()
      db.exec('COMMIT')
    } catch {
      this.error = 'WRITE_FAILED'
      if (db.isTransaction) db.exec('ROLLBACK')
    } finally {
      this.pending.length = 0
      this.pendingBytes = 0
    }
  }

  // Whole segments, from one boundary to the next of the same symbol. The one
  // that ended first goes first, so a quiet symbol keeps the base of its recent
  // changes. A symbol without a later boundary goes with its newest frame. This
  // runs after the insert, so no pending change can lose its checkpoint.
  private evict() {
    const oldest = this.db.prepare(`SELECT *, coalesce(next, newest + 1) AS edge FROM (SELECT i.id, i.symbol,
      (SELECT id FROM frames INDEXED BY cursor WHERE instrument=i.id AND ${BOUNDARY}
        AND id>(SELECT min(id) FROM frames WHERE instrument=i.id) ORDER BY id LIMIT 1) AS next,
      (SELECT max(id) FROM frames WHERE instrument=i.id) AS newest FROM instruments i)
      WHERE newest IS NOT NULL ORDER BY edge LIMIT 1`)
    const drop = this.db.prepare('DELETE FROM frames WHERE instrument=? AND id<?')
    // A flush adds at most 128 segments. The bound matters after a lower limit.
    for (let step = 0; step < 256; step++) {
      if (this.pragma('page_count') - this.pragma('freelist_count') <= this.maxPages * 0.90) return
      const segment = oldest.get()
      if (!segment) return
      drop.run(segment.id, segment.edge)
      if (segment.next === null) this.chains.delete(String(segment.symbol))
    }
  }

  /** The frame from which a replay reaches `id`. */
  private boundary(instrument: number, id: number) {
    const row = this.db.prepare(`SELECT id FROM frames INDEXED BY cursor
      WHERE instrument=? AND id<=? AND ${BOUNDARY} ORDER BY id DESC LIMIT 1`).get(instrument, id)
    return row && Number(row.id)
  }

  ranges() {
    return this.db.prepare(`SELECT i.symbol AS id, CASE WHEN substr(i.symbol,1,1)='t' THEN 'BITFINEX'
      ELSE substr(i.symbol,1,instr(i.symbol,':')-1) END AS unit,
      a.at AS first, b.at AS last, a.id AS firstId, b.id AS lastId FROM instruments i
      JOIN frames a ON a.id=(SELECT min(id) FROM frames WHERE instrument=i.id)
      JOIN frames b ON b.id=(SELECT max(id) FROM frames WHERE instrument=i.id)
      ORDER BY i.symbol`).all() as Range[]
  }

  status() {
    return { state: this.error ?? (this.enabled ? 'RECORDING' : 'DISABLED'),
      maxMiB: this.maxMiB, instruments: this.ranges() }
  }

  page(instrument: string, query: PlaybackQuery): Frame[] {
    const { at, after = 0, before = Infinity, limit = 64 } = query
    const end = Math.min(query.end ?? Infinity, before - 1, Number.MAX_SAFE_INTEGER)
    const db = this.db
    const key = Number(db.prepare('SELECT id FROM instruments WHERE symbol=?').get(instrument)?.id ?? 0)
    let first = after + 1
    if (at !== undefined) {
      const start = db.prepare(`SELECT id FROM frames INDEXED BY boundaries
        WHERE instrument=? AND at<=? AND id<=? AND ${BOUNDARY} ORDER BY at DESC, id DESC LIMIT 1`).get(key, at, end)
      if (!start) return []
      first = Number(start.id)
      // Time never decreases, so this stops at the next boundary at the latest.
      for (const row of db.prepare('SELECT id, at FROM frames WHERE instrument=? AND id>=? AND id<=? ORDER BY id')
        .iterate(key, first, end)) {
        if (Number(row.at) > at) break
        first = Number(row.id)
      }
    } else if (before !== Infinity) {
      first = Number(db.prepare(`SELECT min(id) AS id FROM
        (SELECT id FROM frames WHERE instrument=? AND id<=? ORDER BY id DESC LIMIT ?)`).get(key, end, limit)?.id ?? 0)
    }
    const frames: Frame[] = []
    const book = this.replay
    book.reset()
    // Eviction leaves a boundary as the first frame, so there is always a base.
    for (const row of db.prepare('SELECT id, at, sequence, change, book FROM frames WHERE instrument=? AND id>=? AND id<=? ORDER BY id')
      .iterate(key, this.boundary(key, first) ?? first, end)) {
      if (frames.length >= limit) break
      const { id, at, sequence, change, book: checkpoint } = row as Row
      const orders = change && decode(change), base = checkpoint && decode(checkpoint)
      const applied = base ?? orders
      if (!applied) book.reset()
      else if (!book.apply(!!base, applied)) throw Error('Invalid L3 frame')
      if (id >= first) {
        frames.push({ id, at, sequence, kind: orders ? 'update' : base ? 'snapshot' : 'gap',
          change: orders && orders[0], orders: applied && book.read(VISIBLE) })
      }
    }
    return frames
  }

  close() {
    clearInterval(this.timer)
    this.flush()
    this.db.close()
  }
}
