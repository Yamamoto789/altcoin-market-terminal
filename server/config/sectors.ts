import type { Sector } from '../../handoff/types.ts'

const groups: Record<Exclude<Sector, 'Other'>, string[]> = {
  L1: ['ADA', 'ALGO', 'APT', 'ATOM', 'AVAX', 'BNB', 'DOT', 'EGLD', 'FTM', 'HBAR', 'ICP', 'INJ', 'KAS', 'NEAR', 'SEI', 'SOL', 'SUI', 'TON', 'TRX', 'XLM', 'XRP'],
  L2: ['ARB', 'BLAST', 'IMX', 'MANTA', 'METIS', 'OP', 'POL', 'STRK', 'ZK'],
  Meme: ['1000BONK', '1000FLOKI', '1000PEPE', 'BONK', 'BOME', 'DOGE', 'FLOKI', 'MEME', 'NEIRO', 'PEPE', 'POPCAT', 'SHIB', 'WIF'],
  DeFi: ['1INCH', 'AAVE', 'COMP', 'CRV', 'DYDX', 'ENA', 'JUP', 'LDO', 'LINK', 'MKR', 'PENDLE', 'RUNE', 'SNX', 'SUSHI', 'UNI'],
  AI: ['AI', 'ARKM', 'FET', 'GRASS', 'NEIRO', 'NMR', 'OCEAN', 'RENDER', 'TAO', 'VIRTUAL', 'WLD'],
  Gaming: ['AXS', 'GALA', 'ILV', 'PIXEL', 'PORTAL', 'RONIN', 'SAND', 'YGG'],
}

const lookup = new Map<string, Sector>()
for (const [sector, bases] of Object.entries(groups) as [Sector, string[]][]) {
  for (const base of bases) lookup.set(base, sector)
}

export function sectorFor(base: string): Sector {
  return lookup.get(base.toUpperCase()) ?? 'Other'
}
