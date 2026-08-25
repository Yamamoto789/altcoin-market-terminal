/* eslint-disable react-refresh/only-export-components */
import assert from 'node:assert/strict'
import React from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { usePollingSnapshot } from '../src/data/hooks'
import type { Snapshot } from '../handoff/types'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

type TimerCallback = () => void
let timerId = 0
const timers = new Map<number, TimerCallback>()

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
  },
})

const snapshot = <T,>(data: T): Snapshot<T> => ({ data, computedAt: 1_787_500_000_000, stale: false })
const flush = async () => { await Promise.resolve(); await Promise.resolve() }
const fireTimers = async () => {
  for (const callback of [...timers.values()]) callback()
  await flush()
}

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
  usePollingSnapshot(() => run(semantic), `probe:${semantic}`, 1_000, enabled)
  return null
}

let calls: string[] = []
const success = async (semantic: string) => {
  calls.push(semantic)
  return snapshot(semantic)
}

let renderer: ReactTestRenderer
await act(async () => {
  renderer = create(<Probe semantic="BTCUSDT" run={success} />)
  await flush()
})
assert.deepEqual(calls, ['BTCUSDT'], 'initial mount performs one request')
assert.equal(timers.size, 1, 'one polling cadence is scheduled')

await act(async () => {
  renderer.update(<Probe semantic="BTCUSDT" run={success} />)
  await flush()
})
assert.deepEqual(calls, ['BTCUSDT'], 'same-key rerender with a new inline callback performs no request')

await act(fireTimers)
assert.deepEqual(calls, ['BTCUSDT', 'BTCUSDT'], 'the configured cadence performs one refresh')

await act(async () => {
  renderer.update(<Probe semantic="ETHUSDT" run={success} />)
  await flush()
})
assert.deepEqual(calls, ['BTCUSDT', 'BTCUSDT', 'ETHUSDT'], 'semantic key changes refresh immediately with current parameters')
assert.equal(timers.size, 1, 'semantic changes replace rather than multiply the timer')

await act(async () => { renderer.unmount(); await flush() })
assert.equal(timers.size, 0, 'unmount cancels polling')

calls = []
await act(async () => {
  renderer = create(<Probe semantic="DISABLED" enabled={false} run={success} />)
  await flush()
})
assert.deepEqual(calls, [], 'disabled polling performs no request')
assert.equal(timers.size, 0, 'disabled polling schedules no timer')
await act(async () => { renderer.unmount(); await flush() })

let notFoundCalls = 0
const notFound = async () => {
  notFoundCalls += 1
  throw new Error('NOT_FOUND')
}
await act(async () => {
  renderer = create(<Probe semantic="UNKNOWNUSDT" run={notFound} />)
  await flush()
})
assert.equal(notFoundCalls, 1, 'not-found mount performs one bounded request')
await act(async () => {
  renderer.update(<Probe semantic="UNKNOWNUSDT" run={notFound} />)
  await flush()
})
assert.equal(notFoundCalls, 1, 'error-state rerenders do not create a feedback loop')
await act(fireTimers)
assert.equal(notFoundCalls, 2, 'not-found retry occurs only on the published cadence')
await act(async () => { renderer.unmount(); await flush() })
assert.equal(timers.size, 0, 'not-found route cleanup cancels polling')

console.log('polling stability and semantic dependency contract verified')
