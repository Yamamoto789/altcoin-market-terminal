/* eslint-disable react-refresh/only-export-components */
import assert from 'node:assert/strict'
import React from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { useOverview, usePollingSnapshot, useSymbolDetail, type AsyncResult } from '../src/data/hooks'
import { RepositoryProvider, useClock, type TerminalRepository } from '../src/data/repository'
import { WatchlistProvider, useWatchlist, type WatchlistValue } from '../src/data/watchlist'
import { useRemovalFocus } from '../src/lib/focus'
import type { Snapshot } from '../handoff/types'

// tsx compiles this script outside the app's tsconfig, i.e. with the classic
// JSX transform, so the providers under test expect `React` in scope.
Object.assign(globalThis, { React, IS_REACT_ACT_ENVIRONMENT: true })

type TimerCallback = () => void
let timerId = 0
const timers = new Map<number, TimerCallback>()
const timeouts = new Map<number, TimerCallback>()

Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    setInterval(callback: TimerCallback) {
      const id = ++timerId
      timers.set(id, callback)
      return id
    },
    clearInterval(id: number) {
      timers.delete(id)
    },
    setTimeout(callback: TimerCallback) {
      const id = ++timerId
      timeouts.set(id, callback)
      return id
    },
    clearTimeout(id: number) {
      timeouts.delete(id)
    },
  },
})

const snapshot = <T,>(data: T, computedAt = 1_787_500_000_000): Snapshot<T> => ({ data, computedAt, stale: false })
const flush = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve() }
const fireTimers = async () => {
  for (const callback of [...timers.values()]) callback()
  await flush()
}
const fireTimeouts = async () => {
  const due = [...timeouts.values()]
  timeouts.clear()
  for (const callback of due) callback()
  await flush()
}
const mount = async (element: React.ReactElement) => {
  let renderer!: ReactTestRenderer
  await act(async () => {
    renderer = create(element)
    await flush()
  })
  return {
    update: (next: React.ReactElement) => act(async () => { renderer.update(next); await flush() }),
    unmount: () => act(async () => { renderer.unmount(); await flush() }),
  }
}

/* ── cadence and semantic keys ─────────────────────────────────────── */

let seen: AsyncResult<string>
function Probe({
  semantic,
  enabled = true,
  run,
}: {
  semantic: string
  enabled?: boolean
  run: (semantic: string) => Promise<Snapshot<string>>
}) {
  // Intentionally inline: correctness must not depend on a page author
  // remembering to memoize this closure.
  const result = usePollingSnapshot(() => run(semantic), `probe:${semantic}`, 1_000, enabled)
  React.useEffect(() => { seen = result })
  return null
}

let calls: string[] = []
const success = async (semantic: string) => {
  calls.push(semantic)
  return snapshot(semantic)
}

let probe = await mount(<Probe semantic="BTCUSDT" run={success} />)
assert.deepEqual(calls, ['BTCUSDT'], 'initial mount performs one request')
assert.equal(timers.size, 1, 'one polling cadence is scheduled')

await probe.update(<Probe semantic="BTCUSDT" run={success} />)
assert.deepEqual(calls, ['BTCUSDT'], 'same-key rerender with a new inline callback performs no request')

await act(fireTimers)
assert.deepEqual(calls, ['BTCUSDT', 'BTCUSDT'], 'the configured cadence performs one refresh')

await probe.update(<Probe semantic="ETHUSDT" run={success} />)
assert.deepEqual(calls, ['BTCUSDT', 'BTCUSDT', 'ETHUSDT'], 'semantic key changes refresh immediately with current parameters')
assert.equal(timers.size, 1, 'semantic changes replace rather than multiply the timer')

await probe.unmount()
assert.equal(timers.size, 0, 'unmount cancels polling')

calls = []
probe = await mount(<Probe semantic="DISABLED" enabled={false} run={success} />)
assert.deepEqual(calls, [], 'disabled polling performs no request')
assert.equal(timers.size, 0, 'disabled polling schedules no timer')
await probe.unmount()

let notFoundCalls = 0
const notFound = async () => {
  notFoundCalls += 1
  throw new Error('NOT_FOUND')
}
probe = await mount(<Probe semantic="UNKNOWNUSDT" run={notFound} />)
assert.equal(notFoundCalls, 1, 'not-found mount performs one bounded request')
await probe.update(<Probe semantic="UNKNOWNUSDT" run={notFound} />)
assert.equal(notFoundCalls, 1, 'error-state rerenders do not create a feedback loop')
await act(fireTimers)
assert.equal(notFoundCalls, 2, 'not-found retry occurs only on the published cadence')
assert.equal(timeouts.size, 0, 'a polled resource schedules no second retry path')
await probe.unmount()
assert.equal(timers.size, 0, 'not-found route cleanup cancels polling')

/* ── one key's answer never stands in for another's ────────────────── */

const failing = new Set<string>()
const selective = async (semantic: string) => {
  if (failing.has(semantic)) throw new Error(`failed ${semantic}`)
  return snapshot(semantic)
}
probe = await mount(<Probe semantic="AAA" run={selective} />)
assert.equal(seen!.data, 'AAA')

failing.add('AAA')
await act(fireTimers)
assert.equal(seen!.data, 'AAA', 'a failed refresh keeps the snapshot of the same key')
assert.equal(seen!.error?.message, 'failed AAA', 'and reports the failure next to it')
assert.equal(seen!.loading, false)

let releaseB!: (value: Snapshot<string>) => void
const slowB = (semantic: string) => semantic === 'BBB'
  ? new Promise<Snapshot<string>>((resolve) => { releaseB = resolve })
  : selective(semantic)
await probe.update(<Probe semantic="BBB" run={slowB} />)
assert.equal(seen!.data, null, 'switching key shows nothing from the previous key while loading')
assert.equal(seen!.error, null, 'nor its error')
assert.equal(seen!.loading, true)
await act(async () => { releaseB(snapshot('BBB')); await flush() })
assert.equal(seen!.data, 'BBB')

failing.add('CCC')
await probe.update(<Probe semantic="CCC" run={selective} />)
assert.equal(seen!.data, null, 'a key whose first request fails has no data, not its predecessor’s')
assert.equal(seen!.error?.message, 'failed CCC')
await probe.unmount()

/* ── responses slower than the interval ────────────────────────────── */

let slowCalls = 0
let releaseSlow!: (value: Snapshot<string>) => void
const slow = () => {
  slowCalls += 1
  return new Promise<Snapshot<string>>((resolve) => { releaseSlow = resolve })
}
probe = await mount(<Probe semantic="SLOW" run={slow} />)
await act(fireTimers)
await act(fireTimers)
await act(fireTimers)
assert.equal(slowCalls, 1, 'ticks do not pile up behind, or restart, a running request')
await act(async () => { releaseSlow(snapshot('arrived')); await flush() })
assert.equal(seen!.data, 'arrived', 'an answer slower than the cadence is kept')
await act(fireTimers)
assert.equal(slowCalls, 2, 'polling resumes once the slow request has settled')
await probe.unmount()

/* ── event revisions ───────────────────────────────────────────────── */

const pending = new Map<string, { resolve: (value: Snapshot<never>) => void; reject: (error: Error) => void }>()
const requests: string[] = []
const deferred = (id: string) => {
  requests.push(id)
  return new Promise<Snapshot<never>>((resolve, reject) => pending.set(id, { resolve, reject }))
}
const settle = (id: string, data: unknown) => act(async () => {
  pending.get(id)!.resolve(snapshot(data) as Snapshot<never>)
  await flush()
})
const eventRepo = {
  getOverview: (id: string) => deferred(`overview:${id}`),
  getSymbolDetail: (id: string, symbol: string) => deferred(`detail:${id}:${symbol}`),
} as unknown as TerminalRepository

let overviewSeen: AsyncResult<unknown>
function OverviewProbe({ id, revision }: { id: string; revision: number }) {
  const result = useOverview(id, revision)
  React.useEffect(() => { overviewSeen = result })
  return null
}
const inRepo = (node: React.ReactNode) => <RepositoryProvider repository={eventRepo}>{node}</RepositoryProvider>

const overview = await mount(inRepo(<OverviewProbe id="EVT-1" revision={1} />))
await settle('overview:EVT-1', 'first')
assert.equal(overviewSeen!.data, 'first')
await overview.update(inRepo(<OverviewProbe id="EVT-1" revision={2} />))
assert.equal(requests.length, 2, 'a new snapshot of the same event is fetched')
assert.equal(overviewSeen!.data, 'first', 'the previous revision stays up meanwhile')
assert.equal(overviewSeen!.refreshing, true)
await settle('overview:EVT-1', 'second')
assert.equal(overviewSeen!.data, 'second')

await overview.update(inRepo(<OverviewProbe id="EVT-1" revision={3} />))
await act(async () => { pending.get('overview:EVT-1')!.reject(new Error('blip')); await flush() })
assert.equal(overviewSeen!.data, 'second')
assert.equal(overviewSeen!.error?.message, 'blip')
const beforeRetry = requests.length
await act(fireTimeouts)
assert.equal(requests.length, beforeRetry + 1, 'a failed event read retries without waiting for the next bar')
await settle('overview:EVT-1', 'third')
assert.equal(overviewSeen!.error, null)
assert.equal(timeouts.size, 0, 'recovery cancels the retry')

await overview.update(inRepo(<OverviewProbe id="EVT-2" revision={3} />))
assert.equal(overviewSeen!.data, null, 'another event never inherits this one’s overview')
await overview.unmount()

/* ── symbol detail cache ───────────────────────────────────────────── */

let detailSeen: AsyncResult<unknown>
function DetailProbe({ symbol, revision }: { symbol: string; revision: number }) {
  const result = useSymbolDetail('EVT-1', symbol, revision)
  React.useEffect(() => { detailSeen = result })
  return null
}
requests.length = 0
let detail = await mount(inRepo(<DetailProbe symbol="ACEUSDT" revision={1} />))
await settle('detail:EVT-1:ACEUSDT', 'ace@1')
assert.equal(detailSeen!.data, 'ace@1')
await detail.unmount()

detail = await mount(inRepo(<DetailProbe symbol="ACEUSDT" revision={1} />))
assert.equal(detailSeen!.data, 'ace@1', 'the same revision opens from cache')
assert.equal(requests.length, 1, 'without a second request')

await detail.update(inRepo(<DetailProbe symbol="ACEUSDT" revision={2} />))
assert.equal(requests.length, 2, 'a newer event snapshot expires the cached detail')
assert.equal(detailSeen!.data, 'ace@1')
assert.equal(detailSeen!.refreshing, true, 'the old detail is marked as being replaced')
await settle('detail:EVT-1:ACEUSDT', 'ace@2')
assert.equal(detailSeen!.data, 'ace@2')

await detail.update(inRepo(<DetailProbe symbol="TAOUSDT" revision={2} />))
assert.equal(detailSeen!.data, null, 'another symbol starts empty')
await act(async () => { pending.get('detail:EVT-1:TAOUSDT')!.reject(new Error('down')); await flush() })
assert.equal(detailSeen!.data, null, 'and stays empty when its request fails')
assert.equal(detailSeen!.error?.message, 'down')

await detail.update(inRepo(<DetailProbe symbol="ACEUSDT" revision={2} />))
assert.equal(detailSeen!.data, 'ace@2')
const beforeReload = requests.length
await act(async () => { detailSeen!.reload(); await flush() })
assert.equal(requests.length, beforeReload + 1, 'an explicit reload bypasses the cache')
await detail.unmount()

/* ── watchlist ─────────────────────────────────────────────────────── */

let watch: WatchlistValue
function WatchProbe() {
  const value = useWatchlist()
  React.useEffect(() => { watch = value })
  return null
}
const watchLog: string[] = []
let stored = ['ACEUSDT', 'TAOUSDT']
let serverTime = 1
let readFails = true
let writeFails = false
const liveWatchRepo = {
  getWatchlist: async () => {
    watchLog.push('GET')
    if (readFails) throw new Error('read failed')
    return snapshot([...stored], ++serverTime)
  },
  setWatchlist: async () => { watchLog.push('PUT ALL') },
  addToWatchlist: async (symbol: string) => {
    watchLog.push(`PUT ${symbol}`)
    if (writeFails) throw new Error('write failed')
    stored = [...stored, symbol]
    return snapshot([...stored], ++serverTime)
  },
  removeFromWatchlist: async (symbol: string) => {
    watchLog.push(`DELETE ${symbol}`)
    stored = stored.filter((item) => item !== symbol)
    return snapshot([...stored], ++serverTime)
  },
} as unknown as TerminalRepository
const watchTree = (repository: TerminalRepository) => (
  <RepositoryProvider repository={repository}><WatchlistProvider><WatchProbe /></WatchlistProvider></RepositoryProvider>
)

let watchlist = await mount(watchTree(liveWatchRepo))
assert.equal(watch!.ready, false)
assert.equal(watch!.readError?.message, 'read failed', 'a failed first read is reported, not shown as an empty list')
assert.equal(watch!.locked('WIFUSDT'), true)
await act(async () => { watch!.toggle('WIFUSDT'); await flush() })
assert.deepEqual(watchLog, ['GET'], 'nothing is written while the stored list is unknown')

readFails = false
await act(async () => { watch!.reload(); await flush() })
assert.deepEqual(watch!.symbols, ['ACEUSDT', 'TAOUSDT'])
assert.deepEqual(watchLog, ['GET', 'GET'], 'mounting and loading never write the list back')

// Another tab adds a symbol this tab has not seen.
stored = [...stored, 'SUIUSDT']
await act(async () => { watch!.toggle('WIFUSDT'); watch!.toggle('WIFUSDT'); await flush() })
assert.deepEqual(watchLog.slice(2), ['PUT WIFUSDT'], 'one click is one single-symbol write, and a double click is still one')
assert.deepEqual(watch!.symbols, ['ACEUSDT', 'TAOUSDT', 'SUIUSDT', 'WIFUSDT'], 'the server’s list is adopted, including the other tab’s entry')

await act(async () => { watch!.toggle('ACEUSDT'); await flush() })
assert.equal(watchLog.at(-1), 'DELETE ACEUSDT')
assert.equal(watch!.has('ACEUSDT'), false)

writeFails = true
await act(async () => { watch!.toggle('INJUSDT'); await flush() })
assert.equal(watch!.writeError?.message, 'write failed')
assert.equal(watch!.has('INJUSDT'), false, 'a failed write is not shown as saved')
assert.equal(watchLog.at(-1), 'GET', 'the stored list is re-read after a failed write')
assert.equal(watchLog.includes('PUT ALL'), false, 'the whole list is never overwritten')
await watchlist.unmount()

let mockList = ['ACEUSDT']
const contractOnlyRepo = {
  getWatchlist: async () => snapshot([...mockList]),
  setWatchlist: async (symbols: string[]) => { mockList = symbols },
} as unknown as TerminalRepository
watchlist = await mount(watchTree(contractOnlyRepo))
await act(async () => { watch!.toggle('TAOUSDT'); await flush() })
assert.deepEqual(mockList, ['ACEUSDT', 'TAOUSDT'], 'the in-memory mock still supports editing')
assert.deepEqual(watch!.symbols, ['ACEUSDT', 'TAOUSDT'])
await watchlist.unmount()

/* ── session clock ─────────────────────────────────────────────────── */

const realNow = Date.now
const HOUR = 3_600_000
let wall = 1_787_500_000_000
Date.now = () => wall
let clock: number | null = null
function ClockProbe({ anchor }: { anchor: number | null }) {
  const value = useClock(anchor)
  React.useEffect(() => { clock = value })
  return null
}
const clockTree = (source: 'live' | 'mock', anchor: number | null) => (
  <RepositoryProvider repository={eventRepo} source={source}><ClockProbe anchor={anchor} /></RepositoryProvider>
)
const start = wall
let ticking = await mount(clockTree('live', start))
for (let hour = 1; hour <= 8; hour += 1) {
  wall = start + hour * HOUR
  await act(fireTimers)
  await ticking.update(clockTree('live', wall))
}
assert.equal(clock, start + 8 * HOUR, 'eight hours of new snapshots advance the live clock by eight hours, not sixteen')
await ticking.unmount()

wall = start
const pinned = 1_700_000_000_000
ticking = await mount(clockTree('mock', pinned))
wall += HOUR
await act(fireTimers)
assert.equal(clock, pinned + HOUR, 'the mock clock runs on from its pinned instant')
await ticking.update(clockTree('mock', pinned + 5 * HOUR))
assert.equal(clock, pinned + 5 * HOUR, 're-anchoring restarts the elapsed part')
await ticking.update(clockTree('mock', null))
assert.equal(clock, null, 'no anchor, no time')
await ticking.unmount()
Date.now = realNow

/* ── focus after a row is removed ──────────────────────────────────── */

const body = {}
const page = { body, activeElement: body as unknown }
Object.defineProperty(globalThis, 'document', { configurable: true, value: page })
let removing!: (button: Element) => void
function ListProbe({ rows }: { rows: string[] }) {
  const { ref, removing: mark } = useRemovalFocus<HTMLDivElement>(rows.length)
  React.useEffect(() => { removing = mark })
  return <div ref={ref} data-rows={rows} />
}
let listed: string[] = []
const landed: string[] = []
const buttons = new Map<string, Element>()
const buttonFor = (name: string) => {
  if (!buttons.has(name)) buttons.set(name, { focus: () => { landed.push(name) } } as unknown as Element)
  return buttons.get(name)!
}
const listNode = { querySelectorAll: () => listed.map(buttonFor), focus: () => { landed.push('list') } }
let list!: ReactTestRenderer
const showRows = (rows: string[]) => act(async () => {
  listed = rows
  if (list) list.update(<ListProbe rows={rows} />)
  else list = create(<ListProbe rows={rows} />, { createNodeMock: () => listNode })
  await flush()
})
await showRows(['A', 'B', 'C'])
removing(buttonFor('B'))
await showRows(['A', 'B', 'C'])
assert.deepEqual(landed, [], 'focus waits for the row to actually go')
await showRows(['A', 'C'])
removing(buttonFor('C'))
await showRows(['A'])
removing(buttonFor('A'))
await showRows([])
assert.deepEqual(landed, ['C', 'A', 'list'], 'focus lands on the next row, then the previous, then the list')
await showRows(['A', 'B'])
await showRows(['A'])
assert.equal(landed.length, 3, 'rows removed elsewhere do not move focus')
await showRows(['A', 'B'])
removing(buttonFor('A'))
page.activeElement = {}
await showRows(['B'])
assert.equal(landed.length, 3, 'nor is focus pulled back from where the user went')
await act(async () => { list.unmount(); await flush() })

assert.equal(timers.size + timeouts.size, 0, 'no timer outlives its component')

console.log('polling, key isolation, revision, watchlist, clock and focus contracts verified')
