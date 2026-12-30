// Recorded L3 books must replay exactly. Synthetic data in temporary databases
// only: this script never connects to a venue or opens the user database.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createL3Book, ReferenceL3Book, type L3Book, type Order } from '../server/compute/l3Book.ts'
import { venueModule } from '../server/compute/venueCore.ts'
import { OrderArchive } from '../server/storage/orderArchive.ts'

type Frame = ReturnType<OrderArchive['page']>[number]
const BTC = 'tBTCUSD', ETH = 'tETHUSD', PERP = 'tBTCF0:USTF0'
const MiB = 1048576
const MAX_ID = 2n ** 64n - 1n

function withEngine<T>(mode: string, run: () => T): T {
  const previous = process.env.AMT_COMPUTE_ENGINE
  process.env.AMT_COMPUTE_ENGINE = mode
  try { return run() } finally {
    if (previous === undefined) delete process.env.AMT_COMPUTE_ENGINE
    else process.env.AMT_COMPUTE_ENGINE = previous
  }
}

let seed = 1
function random(n: number) {
  seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0
  return ((seed ^ seed >>> 13) >>> 0) % n
}

const strip = (frames: Frame[]) => frames.map(({ id, ...frame }) => { assert(id > 0); return frame })
const digest = (frame: Omit<Frame, 'id'>) => createHash('sha1').update(JSON.stringify(frame)).digest('base64')

/** A live book that records itself and remembers what replay must return. */
class Source {
  readonly symbol: string
  readonly expected: Omit<Frame, 'id'>[] = []
  /** Replaces `expected` in long recordings, whose books would not fit into memory. */
  digests: string[] | null = null
  archive: OrderArchive
  reads = 0
  sequence = 0
  private readonly book: L3Book
  private next = MAX_ID

  constructor(symbol: string, archive: OrderArchive, book: L3Book) {
    this.symbol = symbol
    this.archive = archive
    this.book = book
  }

  order(side = random(2) ? 'bid' as const : 'ask' as const): Order {
    // Few price levels, so that most orders tie. The quantities have no short decimal form.
    return { id: String(this.next--), side, price: side === 'bid' ? 100 - random(6) / 3 : 101 + random(6) / 3, quantity: (1 + random(50)) / 7 }
  }

  private send(at: number, snapshot: boolean, orders: Order[]) {
    assert(this.book.apply(snapshot, orders))
    // Heartbeats and checksums use sequence numbers without a recorded frame.
    this.sequence += 1 + random(3)
    let inside = true
    this.archive.record(this.symbol, at, this.sequence, { snapshot, orders }, () => {
      assert(inside, 'the live book may only be read during the call')
      this.reads++
      return this.book.read(512)
    })
    inside = false
    const frame: Omit<Frame, 'id'> = { at, sequence: this.sequence, kind: snapshot ? 'snapshot' : 'update',
      change: snapshot ? null : orders[0], orders: this.book.read(100) }
    if (this.digests) this.digests.push(digest(frame))
    else this.expected.push(frame)
  }

  snapshot(at: number, count: number) {
    this.sequence = 0
    this.send(at, true, Array.from({ length: 2 * count }, (_, i) => this.order(i % 2 ? 'ask' : 'bid')))
  }

  update(at: number) {
    const { bids, asks } = this.book.read(this.digests ? 100 : 512)
    const held = [...bids, ...asks], order = held[random(held.length)]
    const action = Math.min(bids.length, asks.length) < 3 ? 0 : random(6)
    this.send(at, false, [
      action < 2 ? this.order()
        : action === 2 ? { ...order, price: 0, quantity: 0 }
          : action === 3 ? { ...order, quantity: order.quantity / 3 }
            : action === 4 ? { ...order, quantity: order.quantity * 1.1 }
              : { ...this.order(), id: order.id },
    ])
  }

  gap(at: number) {
    this.archive.record(this.symbol, at, this.sequence, null, () => assert.fail('a gap has no book'))
    this.expected.push({ at, sequence: this.sequence, kind: 'gap', change: null, orders: null })
  }
}

function all(archive: OrderArchive, symbol: string, limit = 64) {
  const frames: Frame[] = []
  for (let page = archive.page(symbol, { limit }); page.length; page = archive.page(symbol, { after: frames.at(-1)!.id, limit })) {
    assert(page.length <= limit)
    frames.push(...page)
  }
  assert(frames.every((frame, i) => !i || frame.id > frames[i - 1].id))
  return frames
}

const dir = mkdtempSync(join(tmpdir(), 'amt-orders-'))
const open: OrderArchive[] = []
function archiveAt(name: string, enabled = true, maxMiB = 4, reserve = 0) {
  const archive = new OrderArchive(name === ':memory:' ? name : join(dir, name), enabled, maxMiB, reserve)
  open.push(archive)
  return archive
}

try {
  // 1. Every combination of live and replaying engine, two interleaved symbols.
  const modes = venueModule() ? ['ts', 'wasm'] : ['ts']
  for (const live of modes) for (const engine of modes) {
    const archive = withEngine(engine, () => archiveAt(':memory:', true, 64))
    const sources = [BTC, PERP].map(symbol => new Source(symbol, archive, live === 'ts' ? new ReferenceL3Book(512) : withEngine(live, () => createL3Book(512))))
    let now = 1000
    // More orders than the capacity, so that updates also drop some.
    sources[0].snapshot(now, 600)
    sources[1].snapshot(now, 100)
    for (let i = 0; i < 1500; i++) {
      if (!random(4)) now += random(3)
      const source = sources[Number(!random(3))]
      if (i === 700) { source.gap(now); source.snapshot(now, 100) }
      source.update(now)
    }
    archive.flush()
    assert.equal(archive.status().state, 'RECORDING')
    assert.deepEqual(archive.page('tNONE', {}), [])
    for (const { symbol, expected, reads } of sources) {
      const frames = all(archive, symbol)
      assert.deepEqual(strip(frames), expected)
      assert(reads <= 2 + Math.ceil(expected.length / 256), 'checkpoints are periodic')
      const range = archive.ranges().find(row => row.id === symbol)!
      assert.deepEqual({ ...range }, { id: symbol, unit: 'BITFINEX', first: frames[0].at, last: frames.at(-1)!.at,
        firstId: frames[0].id, lastId: frames.at(-1)!.id })
      // 2. Seeks and cursors against a naive filter. Many frames share a millisecond.
      assert(new Set(frames.map(frame => frame.at)).size < frames.length / 2)
      for (let i = 0; i < 40; i++) {
        const limit = 1 + random(64), id = 1 + random(range.lastId + 5), end = random(3) ? undefined : 1 + random(range.lastId + 5)
        const visible = frames.filter(frame => frame.id <= (end ?? Infinity))
        assert.deepEqual(archive.page(symbol, { after: id, limit, end }), visible.filter(frame => frame.id > id).slice(0, limit))
        assert.deepEqual(archive.page(symbol, { before: id, limit, end }), visible.filter(frame => frame.id < id).slice(-limit))
        const at = range.first - 2 + random(now - range.first + 5)
        const pivot = visible.findLastIndex(frame => frame.at <= at)
        assert.deepEqual(archive.page(symbol, { at, limit, end }), pivot < 0 ? [] : visible.slice(pivot, pivot + limit))
      }
      assert.equal(archive.page(symbol, {}).length, 64)
    }
  }

  // 3. Lossless values, including those a JSON number or a sign could lose.
  {
    const archive = archiveAt(':memory:')
    const book = createL3Book(512)
    const rows: Order[] = [
      { id: String(MAX_ID), side: 'bid', price: 0.1 + 0.2, quantity: Number.MIN_VALUE },
      { id: '9007199254740993', side: 'bid', price: 1e-8, quantity: 1e300 },
      { id: '0', side: 'ask', price: 1 / 3, quantity: Math.PI },
      { id: '9223372036854775808', side: 'ask', price: Number.MAX_VALUE, quantity: 1 },
    ]
    assert(book.apply(true, rows))
    archive.record(BTC, 5, 1, { snapshot: true, orders: rows }, () => book.read(512))
    const changes: Order[] = [{ id: '0', side: 'ask', price: 0, quantity: 0 }, { id: '7', side: 'bid', price: 0, quantity: 0 }]
    for (const change of changes) {
      assert(book.apply(false, [change]))
      // Time never runs backwards within a recording.
      archive.record(BTC, 4, 9, { snapshot: false, orders: [change] }, () => assert.fail('no checkpoint is due'))
    }
    archive.flush()
    const frames = archive.page(BTC, {})
    assert.deepEqual(frames[0].orders, { bids: [rows[0], rows[1]], asks: [rows[2], rows[3]] })
    assert.deepEqual(frames.slice(1).map(frame => frame.change), changes)
    assert.deepEqual(frames.map(frame => [frame.at, frame.sequence]), [[5, 1], [5, 9], [5, 9]])
    assert.deepEqual(frames[2].orders, book.read(100))
  }

  // 4. Gaps, a start without a snapshot and a failing reader.
  {
    const archive = archiveAt(':memory:')
    const source = new Source(ETH, archive, createL3Book(512))
    const silent = () => assert.fail('a gap has no book')
    archive.record(ETH, 1, 0, null, silent)
    archive.flush()
    assert.deepEqual(archive.ranges(), [], 'nothing was interrupted')
    source.snapshot(10, 20)
    source.gap(11)
    archive.record(ETH, 12, 0, null, silent)
    source.update(13)
    source.update(14)
    assert.equal(source.reads, 2, 'the first change after a gap needs a checkpoint')
    archive.record(ETH, 15, 99, { snapshot: true, orders: [] }, () => { throw Error('reader') })
    source.expected.push({ at: 15, sequence: 99, kind: 'gap', change: null, orders: null })
    source.update(16)
    archive.flush()
    assert.equal(archive.status().state, 'RECORDING')
    assert.deepEqual(strip(archive.page(ETH, {})), source.expected)
  }

  // 5. The files of a killed process, a clean restart and paused recording.
  {
    const archive = archiveAt('live.sqlite')
    const sources = [BTC, ETH].map(symbol => new Source(symbol, archive, createL3Book(512)))
    for (const source of sources) source.snapshot(50, 30)
    for (let i = 0; i < 300; i++) sources[0].update(51 + i)
    sources[1].gap(60)
    archive.flush()
    for (const suffix of ['', '-wal']) {
      if (existsSync(join(dir, 'live.sqlite' + suffix))) cpSync(join(dir, 'live.sqlite' + suffix), join(dir, 'killed.sqlite' + suffix))
    }
    sources[0].archive = archiveAt('killed.sqlite')
    sources[0].expected.push({ at: 350, sequence: null, kind: 'gap', change: null, orders: null })
    assert.deepEqual(strip(sources[0].archive.page(ETH, {})), sources[1].expected, 'an existing gap is not repeated')
    // A host clock that went back, and a feed that continues without a snapshot.
    const reads = sources[0].reads
    sources[0].update(351)
    assert.equal(sources[0].reads, reads + 1)
    sources[0].archive.record(BTC, 5, 1, null, () => assert.fail('a gap has no book'))
    sources[0].expected.push({ at: 351, sequence: 1, kind: 'gap', change: null, orders: null })
    sources[0].archive.close()
    open.splice(open.indexOf(sources[0].archive), 1)
    const paused = archiveAt('killed.sqlite', false)
    assert.deepEqual(strip(all(paused, BTC)), sources[0].expected)
    sources[0].archive = paused
    sources[0].update(400)
    paused.flush()
    assert.equal(paused.status().state, 'DISABLED')
    assert.equal(paused.ranges()[0].last, 351)
  }

  // 6. Retention. Three symbols share 4 MiB: busy, quiet and no longer recorded.
  {
    const archive = archiveAt('full.sqlite')
    const [busy, quiet, old] = [BTC, PERP, ETH].map(symbol => new Source(symbol, archive, createL3Book(512)))
    for (const source of [busy, quiet, old]) source.digests = []
    /** Every retained frame must match the end of the recording. */
    const retained = ({ symbol, digests }: Source) => {
      const found: string[] = []
      for (let page = archive.page(symbol, {}); page.length; page = archive.page(symbol, { after: page.at(-1)!.id })) {
        found.push(...strip(page).map(digest))
      }
      const offset = digests!.length - found.length
      assert(offset >= 0 && found.length > 0)
      for (const [index, hash] of found.entries()) assert.equal(hash, digests![offset + index], symbol + ' retained frame ' + index)
      return found.length
    }
    let now = 1000
    old.snapshot(now, 20)
    old.update(now)
    quiet.snapshot(now, 100)
    busy.snapshot(now, 100)
    for (let i = 1; i <= 45_000; i++) {
      busy.update(++now)
      if (i % 700 === 0) quiet.update(now)
    }
    archive.flush()
    assert.equal(archive.status().state, 'RECORDING')
    assert(statSync(join(dir, 'full.sqlite')).size <= 4 * MiB)
    const kept = [retained(busy), retained(quiet)]
    assert(kept[0] >= 10_000 && kept[0] < 45_000, String(kept))
    assert(kept[1] >= 10, String(kept))
    assert(archive.ranges().find(row => row.id === BTC)!.firstId > 1)
    assert(!archive.ranges().some(row => row.id === ETH))
    // Its stream was alive all the time. The next change starts a new recording.
    const reads = old.reads
    old.update(++now)
    archive.flush()
    assert.equal(old.reads, reads + 1)
    assert.equal(retained(old), 1)
    // No seek replays more than one checkpoint interval.
    const db = new DatabaseSync(join(dir, 'full.sqlite'), { readOnly: true })
    try {
      const rows = db.prepare('SELECT change IS NULL OR book IS NOT NULL AS base FROM frames WHERE instrument=(SELECT id FROM instruments WHERE symbol=?) ORDER BY id').all(BTC)
      let run = 0
      for (const { base } of rows) assert((run = base ? 1 : run + 1) <= 256)
    } finally { db.close() }
    // Reconnect storms write nothing but full books.
    for (let i = 0; i < 400; i++) busy.snapshot(++now, 512)
    archive.flush()
    assert.equal(archive.status().state, 'RECORDING')
    assert(statSync(join(dir, 'full.sqlite')).size <= 4 * MiB)
    assert(retained(busy) >= 64)
  }

  // 7. Storage faults stop the recording, keep its history and spare the feed.
  {
    const low = archiveAt('low.sqlite', true, 4, Number.MAX_SAFE_INTEGER)
    const source = new Source(BTC, low, createL3Book(512))
    source.snapshot(1, 10)
    low.flush()
    source.update(2)
    low.flush()
    assert.equal(low.status().state, 'LOW_SPACE')
    assert.deepEqual(low.ranges(), [])

    const locked = archiveAt('locked.sqlite')
    source.archive = locked
    source.expected.length = 0
    source.snapshot(1, 10)
    locked.flush()
    const other = new DatabaseSync(join(dir, 'locked.sqlite'))
    try {
      other.exec('BEGIN IMMEDIATE')
      source.update(2)
      locked.flush()
      source.update(3)
    } finally { other.close() }
    locked.flush()
    assert.equal(locked.status().state, 'WRITE_FAILED')
    assert.deepEqual(strip(locked.page(BTC, {})), source.expected.slice(0, 1))
    // The missing part is a gap after the restart.
    locked.close()
    open.splice(open.indexOf(locked), 1)
    assert.deepEqual(archiveAt('locked.sqlite').page(BTC, {}).map(frame => frame.kind), ['snapshot', 'gap'])
  }
  console.log('L3 recording parity, lossless orders, seek, gaps, restart, retention and storage faults passed')
} finally {
  for (const archive of open) archive.close()
  rmSync(dir, { recursive: true, force: true })
}
