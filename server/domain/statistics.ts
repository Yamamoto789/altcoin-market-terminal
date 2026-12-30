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
  rank: number
  percentile: number
}

export function rankDescending<T>(items: T[], valueOf: (item: T) => number, tieOf: (item: T) => string): RankedValue<T>[] {
  const sorted = [...items].sort((a, b) => valueOf(b) - valueOf(a) || tieOf(a).localeCompare(tieOf(b)))
  const denominator = Math.max(1, sorted.length - 1)
  return sorted.map((item, index) => ({ item, rank: index + 1, percentile: ((sorted.length - 1 - index) / denominator) * 100 }))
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
  return denominator === 0 ? 0 : covariance / denominator
}
