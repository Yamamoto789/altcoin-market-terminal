import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

export interface FrozenResearchSpec extends Record<string, unknown> {
  specId: string
  specHash: string
  createdAt: string
  developmentPeriod: { from: string; to: string }
  oosPeriod: { from: string; to: string }
  universe: { primarySize: number; liquidityLookbackDays: number; primaryTimingMode: 'PRE_ONSET' | 'PRE_DETECTION' }
  evaluationHorizons: number[]
  forwardHorizons: number[]
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== 'specHash')
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonical(item)]))
  }
  return value
}

export function normalizedSpec(spec: Record<string, unknown>): string {
  return JSON.stringify(canonical(spec))
}

export function frozenSpecHash(spec: Record<string, unknown>): string {
  return createHash('sha256').update(normalizedSpec(spec)).digest('hex')
}

export async function readFrozenSpec(file: string): Promise<FrozenResearchSpec> {
  const spec = JSON.parse(await readFile(file, 'utf8')) as FrozenResearchSpec
  const actual = frozenSpecHash(spec)
  if (spec.specHash !== actual) throw new Error(`Frozen spec hash mismatch: declared ${spec.specHash}, actual ${actual}`)
  return spec
}

export function periodsOverlap(left: { from: number; to: number }, right: { from: number; to: number }): boolean {
  return left.from <= right.to && right.from <= left.to
}

export function assertOosSeparation(
  development: { from: number; to: number }, oos: { from: number; to: number }, allowOverlap = false,
): void {
  if (!allowOverlap && periodsOverlap(development, oos)) {
    throw new Error('OOS period overlaps the frozen development period; use --allow-overlap only for non-primary research diagnostics')
  }
}
