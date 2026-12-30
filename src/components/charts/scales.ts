import type { DistributionBucket } from '../../../handoff/types.ts'

type Bounds = Pick<DistributionBucket, 'lower' | 'upper'>

// Older in-browser snapshots used -Infinity, and the API sent it as null.
const bound = (value: number | null) => value !== null && Number.isFinite(value) ? value : null

/** Read from the bounds, so archived events with the old '>100%' keys also show '≥100%'. */
export function bucketLabel({ lower, upper }: Bounds): string {
  const from = bound(lower), to = bound(upper)
  if (from === null) return to === null ? '—' : `<${to}%`
  return to === null ? `≥${from}%` : `${from}-${to}%`
}

/**
 * Median position on an axis where bucket i spans i ± 0.5. An open-ended bucket
 * has no real width: the low end is drawn from 0 and the high end to 1.5× its
 * bound, so values past those points, such as a negative recovery, sit on the edge.
 */
export function medianPosition(buckets: Bounds[], median: number): number | null {
  if (!Number.isFinite(median)) return null
  const index = buckets.findIndex((bucket) => {
    const from = bound(bucket.lower), to = bound(bucket.upper)
    return (from === null || median >= from) && (to === null || median < to)
  })
  if (index < 0) return null
  const from = bound(buckets[index].lower) ?? 0
  const to = bound(buckets[index].upper) ?? from * 1.5
  return index - 0.5 + Math.min(1, Math.max(0, (median - from) / Math.max(1e-9, to - from)))
}

/** Smallest 1-2-5 half-width, at least 1, that holds every value around zero. */
export function symmetricExtent(values: number[]): number {
  const largest = Math.max(1, ...values.map(Math.abs))
  const power = 10 ** Math.floor(Math.log10(largest))
  return [1, 2, 5, 10].map((step) => step * power).find((extent) => extent >= largest) ?? largest
}
