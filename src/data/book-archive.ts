import { createL3Book, type Order } from '../../server/compute/l3Book.ts'
import type { OrderRecorder } from '../../server/storage/orderArchive.ts'
import type { DepthRecorder } from '../../server/venues/l2Stream.ts'
import type { BookLevel, RecordingRange, RecordedFrame, ReplayCursor, VenueBook } from './terminal-types'

type Payload =
  { depth: VenueBook['depth'] } |
  { sequence: number; change: Order | null; base?: Order[] }
type Row = { id: number; at: number } & Payload
type Block = { firstId: number; lastId: number; first: number; last: number; market: string; unit: string; level: BookLevel; json: string }
type Open = { market: string; unit: string; rows: Row[] }
const limit = 8 * 1024 * 1024
const end = <T,>(list: T[]) => list[list.length - 1]

// Each sealed block is independently replayable. A full L3 checkpoint includes
// the hidden tail, so removing the last visible ID still reveals the right order.
export class BookArchive {
  private readonly blocks: Block[] = []
  private active?: Open
  private serial = 0
  private bytes = 0
  private lastTime = 0
  private readonly level: BookLevel
  private readonly write: (block: Block, removed: number[]) => void

  constructor(level: BookLevel, write: (block: Block, removed: number[]) => void) {
    this.level = level
    this.write = write
  }

  restore(block: Block) {
    this.blocks.push(block)
    this.bytes += block.json.length
    this.serial = block.lastId
    this.lastTime = block.last
  }

  // Closing a tab can interrupt the final IndexedDB transaction.
  finishInterruptedSession() {
    const block = end(this.blocks)
    if (!block) return
    const row = end(JSON.parse(block.json) as Row[])
    if ('depth' in row ? !row.depth : !row.base && !row.change) return
    this.append(block.market, block.unit, block.last, () =>
      'depth' in row ? { depth: null } : { sequence: row.sequence, change: null })
    this.flush()
  }

  private append(market: string, unit: string, at: number, make: (first: boolean) => Payload) {
    if (this.active && this.active.market !== market) this.flush()
    const rows = (this.active ??= { market, unit, rows: [] }).rows
    const data = make(!rows.length)
    this.lastTime = Math.max(at, this.lastTime)
    rows.push({ ...data, id: ++this.serial, at: this.lastTime })
    if (rows.length >= 128) this.flush()
  }

  readonly recordDepth: DepthRecorder = (instrument, at, depth) => {
    const unit = instrument.quantityUnit === 'BASE' ? instrument.base : instrument.quantityUnit
    this.append(instrument.id, unit, at, () => ({ depth }))
    if (!depth) this.flush()
  }
  readonly recordOrder: OrderRecorder = (symbol, at, sequence, update, read) => {
    this.append(symbol, 'BITFINEX', at, first => {
      const checkpoint = update && (first || update.snapshot) ? read() : null
      return { sequence, change: update && !update.snapshot ? update.orders[0] : null,
        base: checkpoint ? [...checkpoint.bids, ...checkpoint.asks] : undefined }
    })
    if (!update) this.flush()
  }

  flush() {
    if (!this.active) return
    const { rows, market, unit } = this.active
    this.active = undefined
    if (!rows.length) return
    const block = { market, unit, level: this.level, firstId: rows[0].id, lastId: end(rows).id,
      first: rows[0].at, last: end(rows).at, json: JSON.stringify(rows) }
    this.restore(block)
    const removed: number[] = []
    while (this.bytes > limit && this.blocks.length > 1) {
      const old = this.blocks.shift()!
      this.bytes -= old.json.length
      removed.push(old.firstId)
    }
    this.write(block, removed)
  }

  ranges(): RecordingRange[] {
    this.flush()
    const ranges = new Map<string, RecordingRange>()
    for (const { market: id, unit, first, last, firstId, lastId } of this.blocks) {
      const range = ranges.get(id)
      if (range) Object.assign(range, { lastId, last })
      else ranges.set(id, { id, unit, first, last, firstId, lastId })
    }
    return [...ranges.values()]
  }

  page(market: string, cursor: ReplayCursor) {
    const { at, before, after, end: stop } = cursor
    const blocks = this.blocks.filter(b => b.market === market && b.firstId <= stop)
    if (!blocks.length || stop < blocks[0].firstId || (after !== undefined && after < blocks[0].firstId)) throw Error('Expired window')
    const last = Math.min(stop, (before ?? Infinity) - 1)
    let first = (after ?? 0) + 1
    if (at !== undefined) {
      const start = blocks.slice().reverse().find(b => b.first <= at)
      if (!start) return []
      const rows = JSON.parse(start.json) as Row[]
      first = end(rows.filter(row => row.at <= at && row.id <= stop)).id
    } else if (before !== undefined) {
      let remaining = 64
      for (let i = blocks.length - 1; i >= 0 && remaining > 0; i--) {
        const b = blocks[i]
        if (b.firstId > last) continue
        const upper = Math.min(last, b.lastId)
        first = Math.max(b.firstId, upper - remaining + 1)
        remaining -= upper - first + 1
      }
    }
    const frames: RecordedFrame[] = []
    const book = this.level === 'L3' ? createL3Book(512) : null
    for (const b of blocks) {
      if (b.lastId < first) continue
      if (b.firstId > last) break
      for (const row of JSON.parse(b.json) as Row[]) {
        const { id, at } = row
        if (id > last || frames.length === 64) return frames
        if ('depth' in row) {
          if (id >= first) frames.push(row)
          continue
        }
        const { base, change, sequence } = row
        const edits = base ?? (change ? [change] : null)
        if (edits && !book!.apply(!!base, edits)) throw Error('Invalid recorded book')
        if (id >= first) frames.push({ id, at, sequence, change, orders: edits && book!.read(100),
          kind: change ? 'update' : base ? 'snapshot' : 'gap' })
      }
    }
    return frames
  }
}

// A second tab must never interleave incompatible sequences in the same tape.
// If storage is blocked, quota is exhausted or the lock is busy, keep a
// bounded memory-only history and show that fact in the interface.
export class BrowserHistory {
  private db?: IDBDatabase
  private readonly ready: Promise<void>
  private readonly write = (block: Block, removed: number[]) => {
    if (!this.db) return
    try {
      const tx = this.db.transaction(block.level, 'readwrite')
      tx.onabort = () => this.fallback()
      const store = tx.objectStore(block.level)
      store.put(block)
      for (const key of removed) store.delete(key)
    } catch { this.fallback() }
  }
  readonly L2 = new BookArchive('L2', this.write)
  readonly L3 = new BookArchive('L3', this.write)
  private release?: () => void
  constructor() {
    this.ready = new Promise<void>(resolve => {
      if (!navigator.locks) return resolve()
      void navigator.locks.request('amt.public.books.v1', { ifAvailable: true }, async lock => {
        if (!lock) return resolve()
        const held = new Promise<void>(done => { this.release = done })
        await this.load()
        resolve()
        if (this.db) await held
      }).catch(() => resolve())
    }).catch(() => {})
  }

  private load() {
    return new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('amt.public.books.v1', 1)
      req.onupgradeneeded = () => {
        for (const level of ['L2', 'L3']) req.result.createObjectStore(level, { keyPath: 'firstId' })
      }
      let blocked = false
      req.onblocked = () => { blocked = true; reject() }
      req.onerror = reject
      req.onsuccess = () => {
        const db = req.result
        if (blocked) return db.close()
        const tx = db.transaction(['L2', 'L3'])
        const levels = ['L2', 'L3'] as const
        const reads = levels.map(level => tx.objectStore(level).getAll())
        tx.oncomplete = () => {
          this.db = db
          db.onversionchange = db.onclose = () => this.fallback()
          levels.forEach((level, i) => {
            for (const block of reads[i].result) this[level].restore(block)
            this[level].finishInterruptedSession()
          })
          resolve()
        }
        tx.onabort = () => { db.close(); reject() }
      }
    })
  }

  private fallback() {
    this.db?.close()
    this.db = undefined
    this.release?.()
  }
  async open() { await this.ready }
  get persistent() { return !!this.db }
  flush() { this.L2.flush(); this.L3.flush() }
}
