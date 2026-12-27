import { spawn } from 'node:child_process'
import { appendFileSync, mkdtempSync, readdirSync, renameSync, statfsSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import type { OpportunityService } from '../server/services/opportunityService.ts'
import type { StorageMaintenanceService } from '../server/services/storageMaintenanceService.ts'
import type { SnapshotService } from '../server/services/snapshotService.ts'
import type { MultiVenueFeedManager, VenueFeedStatus } from '../server/venues/feedManager.ts'

const MiB = 1024 ** 2
const barMs = 15 * 60_000
const host = '127.0.0.1'
const venues = ['BINANCE', 'BYBIT', 'OKX', 'HYPERLIQUID']

export function settings(args: string[]) {
  const { values } = parseArgs({ args, options: {
    'duration-seconds': { type: 'string', default: '86400' },
    'interval-seconds': { type: 'string', default: '60' },
  } })
  const duration = Number(values['duration-seconds'])
  const interval = Number(values['interval-seconds'])
  if (!Number.isSafeInteger(duration) || duration < 10 || duration > 72 * 3600 ||
      !Number.isSafeInteger(interval) || interval < 5 || interval > 300 || interval > duration / 2) {
    throw new Error('Duration must be 10–259200 seconds. Interval must be 5–300 seconds and at most half the duration.')
  }
  return { durationMs: duration * 1000, intervalMs: interval * 1000 }
}

export function backendEnv(directory: string, port: number) {
  // Do not inherit exchange, proxy, loader or persisted database overrides.
  return {
    NODE_ENV: 'production', API_HOST: host, API_PORT: String(port),
    DATABASE_PATH: join(directory, 'soak.sqlite'), TMPDIR: directory, TSX_DISABLE_CACHE: '1',
  }
}

export function diskBudget(directory: string) {
  const { bavail, bsize } = statfsSync(directory)
  const bytes = readdirSync(directory).reduce((sum, name) => sum + statSync(join(directory, name)).size, 0)
  return { bytes, free: bavail * bsize }
}

export function budgetExceeded({ bytes, free }: ReturnType<typeof diskBudget>) {
  return bytes >= 1024 * MiB || free < 2048 * MiB
}

type Operations = {
  process: { pid: number; memoryBytes: { rss: number; heapUsed: number } }
  snapshot: { health: ReturnType<SnapshotService['status']>; operations: ReturnType<SnapshotService['operationalStatus']> }
  collection: ReturnType<MultiVenueFeedManager['operationalStatus']>
  venues: VenueFeedStatus[]
  opportunities: ReturnType<OpportunityService['status']>
  storageMaintenance: ReturnType<StorageMaintenanceService['status']>
}

export function extractMetrics(data: Operations, pid: number, at: number) {
  if (pid !== data.process.pid) throw new Error('Unexpected backend PID')
  const { health, operations } = data.snapshot
  const { loaded, discovered } = health.universe
  const coveragePct = discovered > 0 ? 100 * loaded / discovered : 0
  const ageMs = health.computedAt === null ? null : at - health.computedAt
  const ready = health.ready && health.ok && ageMs !== null && ageMs >= 0 && ageMs <= barMs + 300_000 && coveragePct >= 80
  const streams = data.venues.map(({ venue, health, reconnectAttempt, failureCount }) => ({
    venue, state: health.state, reconnectAttempt, failureCount,
  }))
  const disconnected = venues.filter(id => !streams.some(row => row.venue === id && row.state === 'CONNECTED'))
  return {
    ready, ageMs, computedAt: health.computedAt, coveragePct, loaded, discovered,
    storageEnabled: health.storage.enabled,
    storageErrors: operations.storage.writeFailures + data.collection.storage.writeFailures +
      data.opportunities.operations.storage.writeFailures + data.storageMaintenance.failures,
    storageFault: Boolean(health.storage.lastError),
    rss: data.process.memoryBytes.rss, heapUsed: data.process.memoryBytes.heapUsed,
    streams, disconnected, liquidationStream: health.marketStructure?.liquidationStream ?? 'UNAVAILABLE',
    rebuilds: operations.rebuilds, activeEvent: operations.event.activeId,
    opportunityFailures: data.opportunities.operations.calculations.failures,
  }
}

type Metrics = ReturnType<typeof extractMetrics>
type Sample = { at: number; metrics: Metrics | null }
type State = 'RUNNING' | 'STOPPED' | 'FAILED' | 'FINISHED'

export function summarize(samples: Sample[], start: number, now: number, config: ReturnType<typeof settings>, state: State) {
  const { durationMs, intervalMs } = config
  const warmupMs = Math.min(180_000, durationMs / 2)
  const observed = samples.flatMap(({ at, metrics }) => at - start >= warmupMs && metrics ? [metrics] : [])
  const healthy = observed.filter(m => m.ready && m.disconnected.length === 0 && m.liquidationStream === 'CONNECTED'
    && m.storageEnabled && m.storageErrors === 0 && !m.storageFault && m.opportunityFailures === 0)
  const bars = new Set(observed.filter(m => m.ready).map(m => m.computedAt)).size
  const outages = Object.fromEntries(venues.map(id => [id, observed.filter(m => m.disconnected.includes(id)).length]))
  const expected = Math.ceil((durationMs - warmupMs) / intervalMs)
  const last = samples.at(-1)
  const elapsedMs = now - start
  const gaps = samples.filter((s, i) => s.at - (samples[i - 1]?.at ?? start) > intervalMs * 2 + 5_000).length
  const passing = elapsedMs >= durationMs && observed.length >= expected && healthy.length === observed.length &&
    !samples.some(s => s.at - start >= warmupMs && !s.metrics) && !gaps && last?.metrics && now - last.at <= intervalMs + 5000 &&
    bars >= Math.max(1, Math.floor((durationMs - warmupMs) / barMs))
  return {
    status: state === 'FINISHED' ? (passing ? 'PASSED' : 'FAILED') : state,
    startedAt: start, updatedAt: now, elapsedMs, durationMs, intervalMs, warmupMs,
    samples: samples.length, missedRequests: samples.filter(s => !s.metrics).length, gaps,
    observed: observed.length, expected, healthy: healthy.length, ready: observed.filter(m => m.ready).length,
    distinctSnapshots: bars, outages, peakRss: Math.max(0, ...observed.map(m => m.rss)),
    minCoveragePct: observed.length ? Math.min(...observed.map(m => m.coveragePct)) : null,
    latest: last ?? null,
  }
}

async function reservePort() {
  const socket = createServer()
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject)
    socket.listen(0, host, resolve)
  })
  const address = socket.address()
  await new Promise<void>(resolve => socket.close(() => resolve()))
  if (!address || typeof address === 'string') throw new Error('No loopback port')
  return address.port
}

async function main() {
  const config = settings(process.argv.slice(2))
  const port = await reservePort()
  const directory = mkdtempSync(join(tmpdir(), 'binance-soak-'))
  const summaryPath = join(directory, 'summary.json')
  const start = Date.now()
  const deadline = start + config.durationMs
  const samples: Sample[] = []
  let reason: string | null = null
  let stopped = false
  let cleanExit = false
  let logBytes = 0
  const record = (state: State) => {
    const summary = { ...summarize(samples, start, Date.now(), config, state), reason, pid: process.pid, port, cleanExit }
    writeFileSync(summaryPath + '.tmp', JSON.stringify(summary, null, 2))
    renameSync(summaryPath + '.tmp', summaryPath)
    return summary.status
  }
  console.log(JSON.stringify({ directory, summaryPath, pid: process.pid, port, deadline }))
  if (budgetExceeded(diskBudget(directory))) {
    reason = 'DISK_LIMIT'
    record('FAILED')
    process.exitCode = 1
    return
  }
  record('RUNNING')
  const abort = new AbortController()
  const stop = () => { stopped = true; abort.abort() }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  // The child also expires if the supervisor is killed or loses its IPC channel.
  const entry = new URL('../server/index.ts', import.meta.url).href
  const bootstrap = `
    process.once('disconnect', () => process.exit(1))
    setTimeout(() => process.exit(1), ${config.durationMs + 60_000}).unref()
    await import(${JSON.stringify(entry)})
    process.channel?.unref()
  `
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', bootstrap], {
    cwd: directory, env: backendEnv(directory, port), stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  let closed = false
  const done = new Promise<void>(resolve => {
    child.once('error', () => { reason = 'CHILD_ERROR'; abort.abort() })
    child.once('close', code => {
      closed = true
      cleanExit = code === 0
      abort.abort()
      resolve()
    })
  })
  const log = (chunk: Buffer) => {
    const piece = chunk.subarray(0, 8 * MiB - logBytes)
    if (!piece.length) return
    try {
      appendFileSync(join(directory, 'backend.log'), piece)
      logBytes += piece.length
    } catch { reason = 'LOG_WRITE_FAILED'; abort.abort() }
  }
  child.stdout!.on('data', log)
  child.stderr!.on('data', log)
  const hardLimit = setTimeout(() => { reason = 'WATCHDOG'; abort.abort() }, config.durationMs + 10_000)
  try {
    let next = start
    while (!abort.signal.aborted) {
      await delay(Math.max(0, next - Date.now()), undefined, { signal: abort.signal }).catch(() => {})
      if (abort.signal.aborted) break
      const disk = diskBudget(directory)
      if (budgetExceeded(disk)) { reason = 'DISK_LIMIT'; break }
      let metrics: Metrics | null = null
      try {
        const response = await fetch(`http://${host}:${port}/api/system/operations`, {
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]), redirect: 'error',
        })
        if (response.ok && child.pid) metrics = extractMetrics(await response.json() as Operations, child.pid, Date.now())
      } catch { /* A failed probe remains a gap, including during startup. */ }
      if (abort.signal.aborted) break
      const at = Date.now()
      const sample = { at, metrics }
      samples.push(sample)
      appendFileSync(join(directory, 'samples.jsonl'), JSON.stringify({ ...sample, disk }) + '\n')
      record('RUNNING')
      if (metrics && !metrics.storageEnabled) { reason = 'STORAGE_DISABLED'; break }
      if (at >= deadline) break
      next = Math.min(deadline, Math.max(next + config.intervalMs, at))
    }
    if (closed) reason ??= 'EARLY_EXIT'
  } catch { reason = 'SUPERVISOR_ERROR' }
  finally {
    clearTimeout(hardLimit)
    if (!closed) child.kill('SIGTERM')
    const force = setTimeout(() => { reason = 'SHUTDOWN_TIMEOUT'; child.kill('SIGKILL') }, 30_000)
    await done
    clearTimeout(force)
    if (!cleanExit && !stopped) reason ??= 'SHUTDOWN_FAILED'
    const status = record(reason ? 'FAILED' : stopped ? 'STOPPED' : 'FINISHED')
    console.log(JSON.stringify({ status, reason, summaryPath }))
    if (status !== 'PASSED') process.exitCode = stopped ? 130 : 1
  }
}

if (import.meta.main) await main()
