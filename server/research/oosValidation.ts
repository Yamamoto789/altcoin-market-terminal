import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { median } from '../domain/statistics.ts'
import type { UniverseByEventRow } from './historicalUniverse.ts'
import type { FactorEventAggregate } from './multiEventValidation.ts'
import type { ResearchEventRow } from './researchPipeline.ts'

const sourceDirectories = new Set(['server', 'scripts', 'handoff'])
const sourceManifests = new Set(['package.json', 'package-lock.json', 'tsconfig.server.json'])

export async function sourceTreeHash(root: string): Promise<string> {
  const files: string[] = []
  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = path.join(directory, entry.name)
      const relative = path.relative(root, absolute)
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      if (entry.isDirectory()) {
        if (directory !== root || sourceDirectories.has(entry.name)) await walk(absolute)
      } else if (entry.isFile() && (directory === root ? sourceManifests.has(entry.name) : entry.name.endsWith('.ts'))) {
        files.push(relative)
      }
    }
  }
  await walk(root)
  files.sort()
  const hash = createHash('sha256')
  for (const file of files) hash.update(file).update('\0').update(await readFile(path.join(root, file))).update('\0')
  return hash.digest('hex')
}

function combinations(n: number, k: number): number {
  if (k < 0 || k > n) return 0
  let value = 1
  for (let index = 1; index <= Math.min(k, n - k); index += 1) value = value * (n - index + 1) / index
  return value
}

export function exactTwoSidedSignTest(positive: number, negative: number): number | null {
  const total = positive + negative
  if (!total) return null
  const tail = Math.min(positive, negative)
  let probability = 0
  for (let index = 0; index <= tail; index += 1) probability += combinations(total, index) * 0.5 ** total
  return Math.min(1, probability * 2)
}

export function sampleSizeClassification(events: number): 'INSUFFICIENT_DATA' | 'VERY_LOW_CONFIDENCE' | 'PRELIMINARY' | 'MEANINGFUL_RESEARCH_SAMPLE' {
  if (events < 5) return 'INSUFFICIENT_DATA'
  if (events < 8) return 'VERY_LOW_CONFIDENCE'
  if (events < 15) return 'PRELIMINARY'
  return 'MEANINGFUL_RESEARCH_SAMPLE'
}

export function primaryReplicationDecision(input: {
  usableEvents: number; medianIC: number | null; positiveIC: number; negativeIC: number; medianSpread: number | null; positiveSpread: number
}): 'REPLICATED_PROMISING' | 'PARTIAL' | 'FAILED_TO_REPLICATE' | 'INSUFFICIENT_DATA' {
  if (input.usableEvents < 5) return 'INSUFFICIENT_DATA'
  if ((input.medianIC ?? 0) <= 0 || input.positiveIC <= input.negativeIC) return 'FAILED_TO_REPLICATE'
  if ((input.medianSpread ?? 0) > 0 && input.positiveSpread > input.usableEvents / 2) return 'REPLICATED_PROMISING'
  return 'PARTIAL'
}

export function selectedUniverseByEvent(rows: UniverseByEventRow[]): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>()
  for (const row of rows) {
    if (!row.included) continue
    const symbols = result.get(row.eventId) ?? new Set<string>()
    symbols.add(row.symbol)
    result.set(row.eventId, symbols)
  }
  return result
}

export function compareUniverseSelections(primary: UniverseByEventRow[], alternate: UniverseByEventRow[]) {
  const left = selectedUniverseByEvent(primary), right = selectedUniverseByEvent(alternate)
  const eventIds = [...new Set([...left.keys(), ...right.keys()])].sort()
  const rows = eventIds.map((eventId) => {
    const first = left.get(eventId) ?? new Set<string>(), second = right.get(eventId) ?? new Set<string>()
    const shared = [...first].filter((symbol) => second.has(symbol)).length
    const denominator = Math.max(first.size, second.size)
    return {
      eventId, primarySize: first.size, alternateSize: second.size, shared,
      constituentOverlapPct: denominator ? shared / denominator * 100 : 0,
      symbolsChanged: new Set([...first].filter((symbol) => !second.has(symbol)).concat([...second].filter((symbol) => !first.has(symbol)))).size,
    }
  })
  return {
    rows, medianConstituentOverlapPct: rows.length ? median(rows.map((row) => row.constituentOverlapPct)) : null,
    totalSymbolsChanged: rows.reduce((sum, row) => sum + row.symbolsChanged, 0),
  }
}

export function factorCell(
  rows: FactorEventAggregate[], factorKey: string, evaluationHours = 4, forwardHours = 12, target = 'forwardVsBtcPct',
): FactorEventAggregate | null {
  return rows.find((row) => row.factorKey === factorKey && row.evaluationHours === evaluationHours
    && row.forwardHours === forwardHours && row.target === target) ?? null
}

export function eventDetectorMetrics(events: ResearchEventRow[], diagnostics: { stressActive: boolean; medianDrawdownPct: number }[], from: number, to: number) {
  const years = (to - from) / (365.25 * 86_400_000)
  const durations = events.flatMap((event) => event.durationHours === null ? [] : [event.durationHours])
  return {
    events: events.length, eventsPerYear: years > 0 ? events.length / years : 0,
    medianDurationHours: durations.length ? median(durations) : null,
    medianDetectedStressPct: events.length ? median(events.map((event) => event.detectedMedianDrawdownPct)) : null,
    eventOverlapCount: 0,
    stressedPeriodPct: diagnostics.length ? diagnostics.filter((row) => row.stressActive).length / diagnostics.length * 100 : 0,
  }
}
