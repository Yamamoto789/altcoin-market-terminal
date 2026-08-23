import type { RecoveryState } from '../../handoff/types.ts'

export function recoveryRatio(price: number, structuralLow: number, fomoHigh: number): number {
  const range = fomoHigh - structuralLow
  return range <= 0 ? 0 : ((price - structuralLow) / range) * 100
}

export function recoveryState(lastClose: number, fomoHigh: number, recoveryPct: number): RecoveryState {
  if (lastClose > fomoHigh) return 'NEW_HIGH'
  if (recoveryPct >= 80) return 'STRONG'
  if (recoveryPct >= 50) return 'RECOVERING'
  if (recoveryPct >= 20) return 'WEAK'
  return 'CAPITULATION'
}

export function recoveryMilestones(
  timestamps: number[], closes: number[], startIndex: number, structuralLow: number, fomoHigh: number,
): Record<25 | 50 | 80 | 100, { hours: number | null; at: number | null }> {
  const levels = [25, 50, 80, 100] as const
  const result = Object.fromEntries(levels.map((level) => [level, { hours: null, at: null }])) as Record<typeof levels[number], { hours: number | null; at: number | null }>
  for (const level of levels) {
    const target = structuralLow + (fomoHigh - structuralLow) * level / 100
    const index = closes.findIndex((close, candidate) => candidate > startIndex && close >= target)
    if (index >= 0) result[level] = { hours: (timestamps[index] - timestamps[startIndex]) / 3_600_000, at: timestamps[index] }
  }
  return result
}

export function pathEfficiency(closes: number[], startIndex: number): number {
  if (startIndex < 0 || startIndex >= closes.length - 1) return 0
  let travelled = 0
  for (let index = startIndex + 1; index < closes.length; index += 1) travelled += Math.abs(closes[index] - closes[index - 1])
  if (travelled === 0) return 0
  return Math.max(0, Math.min(1, Math.abs(closes.at(-1)! - closes[startIndex]) / travelled))
}

export function recoveryRetention(recoveryPct: number, maxRecoveryPct: number): number | null {
  if (maxRecoveryPct <= 0) return null
  return Math.max(0, Math.min(1, recoveryPct / maxRecoveryPct))
}

export function normalizedGiveBack(recoveryPct: number, maxRecoveryPct: number): number | null {
  const retained = recoveryRetention(recoveryPct, maxRecoveryPct)
  return retained === null ? null : 1 - retained
}

export function recoveryVelocitySinceLow(recoveryPct: number, hoursSinceStructuralLow: number, minimumHours = 1): number | null {
  return hoursSinceStructuralLow < minimumHours ? null : recoveryPct / hoursSinceStructuralLow
}

export function linearSlopePerHour(timestamps: number[], values: number[]): number | null {
  if (timestamps.length !== values.length || timestamps.length < 3) return null
  const origin = timestamps[0]
  const x = timestamps.map((timestamp) => (timestamp - origin) / 3_600_000)
  const meanX = x.reduce((sum, value) => sum + value, 0) / x.length
  const meanY = values.reduce((sum, value) => sum + value, 0) / values.length
  let covariance = 0, variance = 0
  for (let index = 0; index < x.length; index += 1) {
    covariance += (x[index] - meanX) * (values[index] - meanY)
    variance += (x[index] - meanX) ** 2
  }
  return variance === 0 ? null : covariance / variance
}

export function recoverySlope(
  timestamps: number[], recoveryValues: number[], evaluationAt: number, windowHours: number,
): number | null {
  const from = evaluationAt - windowHours * 3_600_000
  const selected = timestamps.map((timestamp, index) => ({ timestamp, value: recoveryValues[index] }))
    .filter((item) => item.timestamp >= from && item.timestamp <= evaluationAt)
  return linearSlopePerHour(selected.map((item) => item.timestamp), selected.map((item) => item.value))
}
