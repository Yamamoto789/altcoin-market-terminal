import { createHash } from 'node:crypto'
import type { AlertEvent, AlertRule, VenueId } from '../storage/types.ts'

export interface AlertSymbolState {
  symbol: string
  aboveEma200: boolean | null
  recoveryPct: number | null
  inWatchlist: boolean
  fundingRate: number | null
  oiChangePct: number | null
  venue?: VenueId | null
}

export interface AlertOpportunityState {
  id: string
  symbol: string
  venueA: VenueId
  venueB: VenueId
  netEdgePct: number | null
  actionable: boolean
}

export interface AlertEvaluationContext {
  evaluatedAt: number
  activeEventId: string | null
  previousActiveEventId: string | null
  marketStressActive: boolean
  previousMarketStressActive: boolean
  symbols: AlertSymbolState[]
  previousSymbols: AlertSymbolState[]
  opportunities: AlertOpportunityState[]
  previousOpportunities?: AlertOpportunityState[]
}

const numericParameter = (rule: AlertRule, key: string): number | null => {
  const value = rule.parameters[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

const stringParameter = (rule: AlertRule, key: string): string | null => {
  const value = rule.parameters[key]
  return typeof value === 'string' ? value.toUpperCase() : null
}

function eventFor(rule: AlertRule, context: AlertEvaluationContext, key: string, payload: Record<string, unknown>): AlertEvent {
  const identity = rule.type === 'MARKET_STRESS_EVENT_DETECTED' && context.activeEventId
    ? key : `${context.evaluatedAt}:${key}`
  const digest = createHash('sha256').update(`${rule.id}:${identity}`).digest('hex').slice(0, 20)
  return {
    id: `ALERT-${digest}`, ruleId: rule.id, type: rule.type, symbol: rule.symbol,
    venue: rule.venue, status: 'TRIGGERED', payload,
    createdAt: context.evaluatedAt, triggeredAt: context.evaluatedAt, acknowledgedAt: null,
  }
}

export function evaluateAlertRules(rules: AlertRule[], context: AlertEvaluationContext): AlertEvent[] {
  const currentSymbols = new Map(context.symbols.map((state) => [state.symbol, state]))
  const previousSymbols = new Map(context.previousSymbols.map((state) => [state.symbol, state]))
  const events: AlertEvent[] = []
  for (const rule of rules) {
    if (!rule.enabled) continue
    if (rule.type === 'MARKET_STRESS_EVENT_DETECTED') {
      const newlyStressed = context.marketStressActive && !context.previousMarketStressActive
      const newEvent = context.activeEventId !== null && context.activeEventId !== context.previousActiveEventId
      if ((newlyStressed && !context.activeEventId) || newEvent) events.push(eventFor(rule, context, context.activeEventId ?? 'stress', {
        eventId: context.activeEventId, marketStressActive: context.marketStressActive,
      }))
      continue
    }
    if (rule.type === 'CROSS_EXCHANGE_OPPORTUNITY') {
      const threshold = numericParameter(rule, 'netEdgePctGte')
      if (threshold === null) continue
      const previous = new Map((context.previousOpportunities ?? []).map((opportunity) => [opportunity.id, opportunity]))
      const actionableOnly = rule.parameters.actionableOnly !== false
      for (const opportunity of context.opportunities) {
        if (rule.symbol && opportunity.symbol !== rule.symbol) continue
        if (rule.venue && rule.venue !== opportunity.venueA && rule.venue !== opportunity.venueB) continue
        const prior = previous.get(opportunity.id)
        const previousEdge = actionableOnly && !prior?.actionable ? null : prior?.netEdgePct ?? null
        if ((!actionableOnly || opportunity.actionable) && opportunity.netEdgePct !== null && opportunity.netEdgePct >= threshold
          && (previousEdge === null || previousEdge < threshold)) {
          events.push(eventFor(rule, context, opportunity.id, { opportunityId: opportunity.id, netEdgePct: opportunity.netEdgePct, actionable: opportunity.actionable }))
        }
      }
      continue
    }
    const candidates = rule.symbol ? [currentSymbols.get(rule.symbol)].filter((state): state is AlertSymbolState => Boolean(state)) : context.symbols
    for (const current of candidates) {
      if (rule.venue && current.venue && rule.venue !== current.venue) continue
      const previous = previousSymbols.get(current.symbol)
      if (rule.type === 'SYMBOL_CROSSES_EMA200') {
        const direction = stringParameter(rule, 'direction') ?? 'ABOVE'
        if (current.aboveEma200 === null || previous?.aboveEma200 === null || previous?.aboveEma200 === undefined) continue
        const crossed = direction === 'BELOW'
          ? previous.aboveEma200 && !current.aboveEma200
          : !previous.aboveEma200 && current.aboveEma200
        if (crossed) events.push(eventFor(rule, context, `${current.symbol}:${direction}`, { symbol: current.symbol, direction, aboveEma200: current.aboveEma200 }))
      } else if (rule.type === 'SYMBOL_RECOVERY_THRESHOLD') {
        const threshold = numericParameter(rule, 'recoveryPctGte')
        if (threshold === null || current.recoveryPct === null) continue
        const previousValue = previous?.recoveryPct
        if (current.recoveryPct >= threshold && (previousValue === null || previousValue === undefined || previousValue < threshold)) {
          events.push(eventFor(rule, context, `${current.symbol}:${threshold}`, { symbol: current.symbol, recoveryPct: current.recoveryPct, threshold }))
        }
      } else if (rule.type === 'WATCHLIST_CONDITION') {
        const condition = stringParameter(rule, 'condition') ?? 'ENTER'
        if (!previous) continue
        const changed = condition === 'LEAVE'
          ? previous.inWatchlist && !current.inWatchlist
          : !previous.inWatchlist && current.inWatchlist
        if (changed) events.push(eventFor(rule, context, `${current.symbol}:${condition}`, { symbol: current.symbol, condition }))
      } else if (rule.type === 'FUNDING_EXTREME') {
        const threshold = numericParameter(rule, 'absoluteRateGte')
        if (threshold !== null && current.fundingRate !== null && Math.abs(current.fundingRate) >= threshold
          && (previous?.fundingRate == null || Math.abs(previous.fundingRate) < threshold)) {
          events.push(eventFor(rule, context, `${current.symbol}:${current.fundingRate}`, { symbol: current.symbol, fundingRate: current.fundingRate, threshold }))
        }
      } else if (rule.type === 'OI_REGIME_CHANGE') {
        const threshold = numericParameter(rule, 'absoluteChangePctGte')
        if (threshold !== null && current.oiChangePct !== null && Math.abs(current.oiChangePct) >= threshold
          && (previous?.oiChangePct == null || Math.abs(previous.oiChangePct) < threshold)) {
          events.push(eventFor(rule, context, `${current.symbol}:${current.oiChangePct}`, { symbol: current.symbol, oiChangePct: current.oiChangePct, threshold }))
        }
      }
    }
  }
  return events
}
