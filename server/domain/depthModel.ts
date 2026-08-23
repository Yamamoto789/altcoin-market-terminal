import type { NormalizedDepth, NormalizedDepthLevel, NormalizedInstrument } from '../venues/types.ts'

export type DepthSide = 'BUY' | 'SELL'

export interface DepthExecutionEstimate {
  side: DepthSide
  requestedNotional: number
  executedNotional: number
  baseQuantity: number
  vwap: number | null
  topPrice: number | null
  slippagePct: number | null
  capacityNotional: number
  sufficientLiquidity: boolean
  levelsConsumed: number
}

function baseQuantity(level: NormalizedDepthLevel, instrument: NormalizedInstrument): number | null {
  if (!Number.isFinite(level.price) || level.price <= 0 || !Number.isFinite(level.quantity) || level.quantity < 0) return null
  if (level.quantityUnit === 'BASE') return level.quantity
  if (level.quantityUnit === 'QUOTE') return level.quantity / level.price
  if (instrument.contractMultiplier === null || instrument.contractMultiplier <= 0 || instrument.contractMultiplierUnit === null) return null
  return instrument.contractMultiplierUnit === 'BASE'
    ? level.quantity * instrument.contractMultiplier
    : level.quantity * instrument.contractMultiplier / level.price
}

export function estimateDepthExecution(
  instrument: NormalizedInstrument,
  depth: NormalizedDepth | null,
  side: DepthSide,
  requestedNotional: number,
): DepthExecutionEstimate {
  if (!Number.isFinite(requestedNotional) || requestedNotional <= 0) throw new Error('requestedNotional must be positive')
  const levels = depth ? (side === 'BUY' ? depth.asks : depth.bids) : []
  const normalized = levels.flatMap((level) => {
    const quantity = baseQuantity(level, instrument)
    return quantity === null || quantity === 0 ? [] : [{ price: level.price, baseQuantity: quantity }]
  }).sort((a, b) => side === 'BUY' ? a.price - b.price : b.price - a.price)
  const capacityNotional = normalized.reduce((sum, level) => sum + level.price * level.baseQuantity, 0)
  let remaining = requestedNotional, executedNotional = 0, executedBase = 0, levelsConsumed = 0
  for (const level of normalized) {
    if (remaining <= 1e-9) break
    const levelNotional = level.price * level.baseQuantity
    const takenNotional = Math.min(remaining, levelNotional)
    executedNotional += takenNotional
    executedBase += takenNotional / level.price
    remaining -= takenNotional
    levelsConsumed += 1
  }
  const vwap = executedBase > 0 ? executedNotional / executedBase : null
  const topPrice = normalized[0]?.price ?? null
  const slippagePct = vwap === null || topPrice === null ? null
    : Math.max(0, side === 'BUY' ? (vwap - topPrice) / topPrice * 100 : (topPrice - vwap) / topPrice * 100)
  return {
    side, requestedNotional, executedNotional, baseQuantity: executedBase, vwap, topPrice,
    slippagePct, capacityNotional,
    sufficientLiquidity: remaining <= Math.max(1e-9, requestedNotional * 1e-12),
    levelsConsumed,
  }
}

export function depthNotionalsFromEnv(env: NodeJS.ProcessEnv = process.env): number[] {
  const defaults = [1_000, 5_000, 10_000, 25_000, 50_000, 100_000]
  const raw = env.OPPORTUNITY_NOTIONALS_USD
  if (!raw) return defaults
  const values = raw.split(',').map(Number).filter((value) => Number.isFinite(value) && value > 0)
  return values.length > 0 ? [...new Set(values)].sort((a, b) => a - b) : defaults
}
