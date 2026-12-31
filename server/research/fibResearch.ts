import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import pLimit from 'p-limit'
import type { BinanceClient } from '../binance/client.ts'
import type { RecoveryModelConfig } from '../config/modelSettings.ts'
import { sectorFor } from '../config/sectors.ts'
import { BAR_MS, FORMATION_HOURS, freezePath, fibStudy, partitions, type FibBundle, type FibEvent } from '../domain/fibReplay.ts'
import { toCsv, writeResearchOutput } from './cli.ts'

// Input is the project's two machine-generated ledgers (unquoted IDs,
// numbers and flags). Do not reconstruct membership from today's tickers.
async function ledger(dir: string, name: string, required: string[]) {
  const [header, ...rows] = (await readFile(join(dir, name), 'utf8')).trim().split(/\r?\n/)
  const keys = header.split(',')
  if (required.some(k => !keys.includes(k))) throw new Error(`Invalid columns in ${name}`)
  return rows.map(line => {
    const cells = line.split(',')
    if (cells.length !== keys.length) throw new Error(`Malformed row in ${name}`)
    return Object.fromEntries(keys.map((key, i) => [key, cells[i]])) as Record<string, string>
  })
}

export async function replayLedgers(dir: string, client: Pick<BinanceClient,'klines'>, model: RecoveryModelConfig,
  hours: number, asOf: number) {
  const events = await ledger(dir, 'events.csv', ['eventId','onsetAt','detectedAt','universeSize'])
  const members = await ledger(dir, 'universe-by-event.csv', ['eventId','symbol','included'])
  const failures: { eventId: string; symbol: string; reason: string }[] = []
  const limit = pLimit(Math.min(model.requestConcurrency, 4))
  const output: FibEvent[] = []
  for (const row of events) {
    const id = row.eventId, detectedAt = Number(row.detectedAt), onset = Number(row.onsetAt)
    const selected = members.filter(m => m.eventId === id && m.included === 'true')
    if (!/^EVT-[0-9]+$/.test(id) || output.some(e => e.eventId === id) ||
      !Number.isSafeInteger(onset) || !Number.isSafeInteger(detectedAt) || onset > detectedAt ||
      onset % BAR_MS !== 0 || (detectedAt + 1) % BAR_MS !== 0 ||
      selected.length !== Number(row.universeSize) || new Set(selected.map(m => m.symbol)).size !== selected.length ||
      selected.some(m => !/^[\p{L}\p{N}_]+USDT$/u.test(m.symbol) || (m.universeKnownAt && !(Number(m.universeKnownAt) <= detectedAt)))) {
      throw new Error('Invalid event or membership ledger')
    }
    if (detectedAt > asOf) continue
    const startTime = onset - model.preCrashLookbackHours * 3_600_000
    const endTime = Math.min(asOf, detectedAt + (hours + FORMATION_HOURS) * 3_600_000)
    const count = Math.ceil((endTime + 1 - startTime) / BAR_MS)
    if (count > 1500) throw new Error('Event window exceeds a single Binance request')
    const rows = await Promise.all(selected.map(({symbol}) => limit(async () => {
      const candles = await client.klines(symbol, '15m', { startTime, endTime, limit: count }).catch(() => null)
      const path = candles && freezePath({id, eventOnsetAt: onset, eventDetectedAt: detectedAt},
        symbol, sectorFor(symbol.slice(0,-4)), candles, model, endTime)
      if (!path) failures.push({eventId:id,symbol,reason:candles ? 'no eligible prefix' : 'history unavailable'})
      return path
    })))
    output.push({eventId:id, detectedAt, requested:selected.length, paths:rows.filter(p => p !== null)})
  }
  return { events: output, failures }
}

export async function writeFibReports(prefix: string, bundle: FibBundle, hours: number, costBps: number, metadata: Record<string, unknown>) {
  const { train, test, purged, overlaps } = partitions(bundle.events, bundle.splitAt, hours)
  const levels = [], transitions = [], strategies = [], trades = [], comparisons = []
  for (const [sample, events] of Object.entries({train, test})) {
    const paths = events.flatMap(e => e.paths)
    for (const sector of ['ALL', ...new Set(paths.map(p => p.sector))]) {
      const study = fibStudy(sector === 'ALL' ? paths : paths.filter(p => p.sector === sector), hours, costBps)
      const { total, complete } = study.stats
      const group = {sample,sector,total,complete}
      levels.push(...study.stats.levels.map((l,i) => ({ ...group,...l, endAbove:study.breadth[i].above, endAbovePct:study.breadth[i].abovePct })))
      transitions.push(...study.stats.transitions.map(t => ({ ...group,...t })))
      comparisons.push(...study.comparisons.map(pair => ({ ...group,...pair })))
      strategies.push(...study.strategies.map(s => ({ ...group,...s })))
      if (sector === 'ALL') trades.push(...study.trades.map(t => ({sample,...t})))
    }
  }
  const summary = { ...metadata, hours, costBps, splitAt: bundle.splitAt, formationHours: FORMATION_HOURS,
    events: bundle.events.map(e => ({eventId:e.eventId, requested:e.requested, eligible:e.paths.length,
      sample: overlaps.includes(e) ? 'overlap' : purged.includes(e) ? 'purged' : train.includes(e) ? 'train' : 'test'})) }
  await writeResearchOutput(prefix+'paths.json', JSON.stringify(bundle))
  await writeResearchOutput(prefix+'summary.json', JSON.stringify(summary,null,2))
  for (const [name, rows] of Object.entries({levels,transitions,strategies,comparisons,trades})) {
    await writeResearchOutput(prefix+name+'.csv', toCsv(rows))
  }
  return summary
}
