import type { RegimeEvidence, SupportingSignal } from '../../handoff/regime.ts'
import type { MarketStructureStateResult } from './marketStructureState.ts'
import type { VenueInstrumentFeed } from '../venues/feedManager.ts'
import type { NormalizedTicker } from '../venues/types.ts'

export type VenueEvidence = Pick<RegimeEvidence, 'bookCount' | 'spotCount' | 'signals'>
type Pair = { at: number; spotAt: number; perpAt: number; spot: number; perp: number }
type Sample = { at: number; mid: number; spread: number; depth: number }
const fresh = (at: number, now: number, ttl: number) => at <= now && now - at <= ttl
const change = (end: number, start: number) => (end / start - 1) * 100

// The comparison is always within one contract. Compare the same top-five
// quantity units between complete, consecutive polls, never across venues.
export class VenueRegimeMonitor {
  private books = new Map<string, Sample>()
  private pairs = new Map<string, Pair>()
  private latest?: { at: number; data: VenueEvidence }

  observe(feeds: VenueInstrumentFeed[], spots: Map<string, NormalizedTicker>, now: number, cadence: number) {
    const data: VenueEvidence = { bookCount: 0, spotCount: 0, signals: [] }
    const books = new Map<string, Sample>()
    const pairs = new Map<string, Pair>()
    for (const {instrument, depth, ticker, l2} of feeds) {
      const { id, venue, venueSymbol, marketType } = instrument
      if (marketType !== 'PERPETUAL') continue
      const symbol = venue + ' · ' + venueSymbol
      const prev = this.books.get(id)
      if (depth && depth.instrumentId === id && depth.venue === venue && l2?.state === 'LIVE' &&
          fresh(depth.knownAt, now, l2.staleAfterMs) && depth.bids.length >= 5 && depth.asks.length >= 5) {
        const bid = depth.bids[0].price, ask = depth.asks[0].price
        const mid = (bid + ask) / 2
        const spread = (ask - bid) / mid
        const size = [...depth.bids.slice(0, 5), ...depth.asks.slice(0, 5)].reduce((sum, l) => sum + l.quantity, 0)
        const at = depth.knownAt
        if (spread > 0 && size > 0 && Number.isFinite(size)) {
          books.set(id, { mid, at, depth: size, spread })
          if (prev && prev.at < at && fresh(prev.at, at, 2 * cadence)) {
            data.bookCount++
            const depthPct = change(size, prev.depth), spreadRatio = spread / prev.spread
            if (depthPct <= -50 && spreadRatio >= 2) data.signals.push({
              signal: 'LIQUIDITY_SHOCK', symbol, at, windowMs: at - prev.at,
              metrics: { pricePct: change(mid, prev.mid), depthPct, spreadRatio },
            })
          }
        }
      }
      const spot = spots.get(id)
      if (!spot?.last || !ticker?.last || spot.last <= 0 || ticker.last <= 0 ||
          !Number.isFinite(spot.last) || !Number.isFinite(ticker.last) ||
          spot.venue !== venue || ticker.venue !== venue || ticker.instrumentId !== id || spot.instrumentId === id ||
          !fresh(spot.observedAt, now, cadence) || !fresh(ticker.observedAt, now, cadence) ||
          Math.abs(spot.observedAt - ticker.observedAt) > 5000) continue
      const at = Math.max(spot.observedAt, ticker.observedAt)
      const old = this.pairs.get(id)
      pairs.set(id, { at, spotAt: spot.observedAt, perpAt: ticker.observedAt, spot: spot.last, perp: ticker.last })
      if (!old || spot.observedAt <= old.spotAt || ticker.observedAt <= old.perpAt || !fresh(old.at, at, 2 * cadence)) continue
      data.spotCount++
      const spotPct = change(spot.last, old.spot), pricePct = change(ticker.last, old.perp)
      if (pricePct > 0 && spotPct >= 0.5 && spotPct - pricePct >= 0.25) {
        data.signals.push({ signal: 'SPOT_LED_RALLY', symbol, at, windowMs: at - old.at, metrics: { spotPct, pricePct } })
      }
    }
    this.books = books
    this.pairs = pairs
    this.latest = { at: now, data }
  }

  read(now: number, cadence: number) {
    return this.latest && fresh(this.latest.at, now, cadence * 2) ? this.latest.data : null
  }
}

// Live context is intentionally separate from the closed-bar snapshot.
// A contract-level observation cannot establish the cause of a market-wide move.
export function regimeEvidence(rows: MarketStructureStateResult[], barClose: number, now: number, venue?: VenueEvidence | null): RegimeEvidence {
  const signals: SupportingSignal[] = [...(venue?.signals ?? [])]
  const result = { evaluatedAt: now, structureCount: 0, liquidationCount: 0,
    spotCount: venue?.spotCount ?? 0, bookCount: venue?.bookCount ?? 0, signals }
  for (const r of rows) {
    const { price, openInterest, liquidations: liq, dataQuality, funding, takerFlow, symbol, evaluatedAt: at } = r
    if (r.window.endAt !== barClose || price.endKnownAt !== barClose || !fresh(barClose, now, 20 * 60_000) || !fresh(at, now, 20 * 60_000) || at < barClose ||
        dataQuality.stale || !dataQuality.criticalInputsComplete || price.stale || openInterest.stale ||
        price.changePct === null || openInterest.changePct === null || funding.rate === null || takerFlow.imbalance === null) continue
    result.structureCount++
    const pricePct = price.changePct, oiPct = openInterest.changePct
    const metrics = { pricePct, oiPct, fundingPct: funding.rate * 100, takerImbalance: takerFlow.imbalance }
    const context = { symbol, at, windowMs: r.window.configuredMs }
    if (pricePct <= -1 && oiPct <= -1) signals.push({ ...context, signal: 'DELEVERAGING', metrics })
    if (r.state === 'LEVERAGED_CHASE') signals.push({ ...context, signal: 'LEVERAGED_RALLY', metrics })
    if (r.state === 'RISK_REBUILD' || r.state === 'FAILED_RECOVERY' || r.state === 'SHORT_COVERING') {
      signals.push({ ...context, signal: r.state, metrics })
    }
    if (liq.coverage !== 'FULL' || !liq.observedQuoteVolume || liq.longNotional === null || liq.shortNotional === null) continue
    result.liquidationCount++
    const down = pricePct <= -2 && oiPct <= -1 && liq.longNotional > liq.shortNotional
    const up = pricePct >= 2 && oiPct <= -1 && liq.shortNotional > liq.longNotional
    const liquidationPct = 100 * (down ? liq.longNotional : liq.shortNotional) / liq.observedQuoteVolume
    if ((down || up) && liquidationPct >= 0.1 && (liq.count ?? 0) >= 3) signals.push({
      ...context, signal: down ? 'LONG_LIQUIDATION_CASCADE' : 'SHORT_SQUEEZE', metrics: { ...metrics, liquidationPct },
    })
  }
  return result
}
