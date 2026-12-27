import { median } from '../domain/statistics.ts'
import type { FactorObservation } from './factorValidation.ts'

/** Group without splitting event IDs, which may contain ISO timestamps. */
export function observationGroups(observations: FactorObservation[]): FactorObservation[][] {
  const groups = new Map<string, FactorObservation[]>()
  for (const row of observations) {
    const key = JSON.stringify([row.eventId, row.evaluationHours, row.forwardHours])
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return [...groups.values()]
}

export function numeric<T>(rows: T[], key: keyof T): number[] {
  return rows.flatMap((row) => {
    const value = row[key]
    return typeof value === 'number' && Number.isFinite(value) ? [value] : []
  })
}

export const observedMedian = (values: number[]) => values.length ? median(values) : null
export const observedHitRate = (values: number[], threshold = 0) =>
  values.length ? values.filter((value) => value > threshold).length / values.length * 100 : null
