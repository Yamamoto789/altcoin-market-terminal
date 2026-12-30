export function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const index = (sorted.length - 1) * Math.max(0, Math.min(1, p))
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  if (lower === upper) return sorted[lower]
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower)
}

export function mad(values: number[]): number {
  if (values.length === 0) return 0
  const center = median(values)
  return median(values.map((value) => Math.abs(value - center)))
}

// A cross-section has one center and dispersion, shared by every member.
export function robustNormalizer(population: number[]) {
  const center = median(population)
  const deviation = median(population.map(value => Math.abs(value - center)))
  return (value: number) => deviation === 0 ? 0 : (0.67448975 * (value - center)) / deviation
}

export function robustZ(value: number, population: number[]): number {
  return robustNormalizer(population)(value)
}

export interface RankedValue<T> {
  item: T
  /** Unique display position. Only this field uses `tieOf` to order equal values. */
  order: number
  /** Competition rank: equal values share the best one, e.g. 1, 1, 3. */
  rank: number
  /** Mid-rank percentile, 0..100. Equal values share it. A lone or fully tied sample sits at 50. */
  percentile: number
}

export function rankDescending<T>(items: T[], valueOf: (item: T) => number, tieOf: (item: T) => string): RankedValue<T>[] {
  const sorted = [...items].sort((a, b) => valueOf(b) - valueOf(a) || tieOf(a).localeCompare(tieOf(b)))
  const last = sorted.length - 1
  const ranked: RankedValue<T>[] = []
  for (let start = 0; start < sorted.length;) {
    let end = start
    while (end < last && valueOf(sorted[end + 1]) === valueOf(sorted[start])) end += 1
    const percentile = last ? (last - (start + end) / 2) / last * 100 : 50
    for (let index = start; index <= end; index += 1) ranked.push({ item: sorted[index], order: index + 1, rank: start + 1, percentile })
    start = end + 1
  }
  return ranked
}

function averageRanks(values: number[]): number[] {
  const indexed = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value || a.index - b.index)
  const ranks = Array(values.length).fill(0) as number[]
  for (let start = 0; start < indexed.length;) {
    let end = start + 1
    while (end < indexed.length && indexed[end].value === indexed[start].value) end += 1
    const rank = (start + 1 + end) / 2
    for (let cursor = start; cursor < end; cursor += 1) ranks[indexed[cursor].index] = rank
    start = end
  }
  return ranks
}

/** Null when undefined: fewer than three pairs, or either side is constant. */
export function spearmanRankCorrelation(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 3) return null
  const rx = averageRanks(x), ry = averageRanks(y)
  const mx = rx.reduce((sum, value) => sum + value, 0) / rx.length
  const my = ry.reduce((sum, value) => sum + value, 0) / ry.length
  let covariance = 0, varianceX = 0, varianceY = 0
  for (let index = 0; index < rx.length; index += 1) {
    const dx = rx[index] - mx, dy = ry[index] - my
    covariance += dx * dy; varianceX += dx * dx; varianceY += dy * dy
  }
  const denominator = Math.sqrt(varianceX * varianceY)
  return denominator === 0 ? null : covariance / denominator
}
