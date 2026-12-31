import type { RecoveryLevel } from '@contracts/types'

export type LevelMode = 'R' | 'Fib'

const fibLevels = [
  [78.6, '#3EB88C'],
  [61.8, '#75C9DE'],
  [50, '#C99A3A'],
  [38.2, '#AC99E8'],
  [23.6, '#CE7A45'],
] as const

const recoveryInk = { 25: '#CE7A45', 50: '#C99A3A', 80: '#3EB88C', 100: '#E4EAF2' }

interface PriceLine {
  kind: RecoveryLevel['kind'] | 'FIB'
  title: string
  color: string
  price: number
}

// Both grids measure the rebound from the event's structural low. Wick low is
// a separate reference. Fib lines have no analytical state or milestone times.
export function priceOverlay(levels: RecoveryLevel[], requested: LevelMode) {
  const high = levels.find(l => l.kind === 'FOMO_HIGH')?.price
  const low = levels.find(l => l.kind === 'STRUCTURAL_LOW')?.price
  const lines: PriceLine[] = []
  const canSwitch = high != null && low != null && Number.isFinite(high) && low > 0 && high > low
  const fib = canSwitch && requested === 'Fib'

  for (const { kind, price, pct } of levels) {
    if (kind === 'FOMO_HIGH') {
      lines.push({ kind, price, title: fib ? 'FOMO HIGH · Fib 100%' : 'FOMO HIGH · R100', color: '#E4EAF2' })
    } else if (kind === 'STRUCTURAL_LOW') {
      lines.push({ kind, price, title: 'STRUCTURAL LOW', color: '#B84F49' })
    } else if (kind === 'WICK_LOW') {
      lines.push({ kind, price, title: 'WICK LOW', color: '#7A3733' })
    } else if (!fib && pct != null && !(pct === 100 && high != null)) {
      lines.push({ kind, price, title: `R${pct}`, color: recoveryInk[pct] })
    }
  }
  if (fib) {
    for (const [pct, color] of fibLevels) {
      lines.push({ kind: 'FIB', title: `Fib ${pct}%`, color, price: low + (high - low) * pct / 100 })
    }
  }
  lines.sort((a, b) => b.price - a.price)
  return { lines, canSwitch, fib }
}

export type PriceOverlay = ReturnType<typeof priceOverlay>
