/**
 * What each backend alert rule reads from `parameters`. A rule saved without
 * its threshold is accepted by the store but can never fire, so the form
 * starts from a working template and refuses to submit an incomplete one.
 */

import type { AlertRuleType } from './terminal-types'

interface AlertParameterSpec {
  template: Record<string, unknown>
  /** Finite, non-negative unless `signed`. */
  numeric?: string
  signed?: boolean
  /** Allowed values; the backend assumes the first one when it is absent. */
  choice?: { key: string; values: readonly string[] }
}

export const ALERT_PARAMETERS: Record<AlertRuleType, AlertParameterSpec> = {
  MARKET_STRESS_EVENT_DETECTED: { template: {} },
  SYMBOL_CROSSES_EMA200: { template: { direction: 'ABOVE' }, choice: { key: 'direction', values: ['ABOVE', 'BELOW'] } },
  SYMBOL_RECOVERY_THRESHOLD: { template: { recoveryPctGte: 80 }, numeric: 'recoveryPctGte', signed: true },
  WATCHLIST_CONDITION: { template: { condition: 'ENTER' }, choice: { key: 'condition', values: ['ENTER', 'LEAVE'] } },
  FUNDING_EXTREME: { template: { absoluteRateGte: 0.001 }, numeric: 'absoluteRateGte' },
  OI_REGIME_CHANGE: { template: { absoluteChangePctGte: 5 }, numeric: 'absoluteChangePctGte' },
  CROSS_EXCHANGE_OPPORTUNITY: { template: { netEdgePctGte: 0.1, actionableOnly: true }, numeric: 'netEdgePctGte', signed: true },
}

export const parameterTemplate = (type: AlertRuleType) => JSON.stringify(ALERT_PARAMETERS[type].template, null, 2)

export type ParsedParameters =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; reason: 'NOT_JSON' | 'NOT_OBJECT' | 'NUMBER_REQUIRED' | 'INVALID_CHOICE'; key?: string; values?: readonly string[] }

export function parseAlertParameters(type: AlertRuleType, text: string): ParsedParameters {
  let value: unknown
  try {
    value = JSON.parse(text.trim() || '{}')
  } catch {
    return { ok: false, reason: 'NOT_JSON' }
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return { ok: false, reason: 'NOT_OBJECT' }
  const parameters = value as Record<string, unknown>
  const { numeric, signed, choice } = ALERT_PARAMETERS[type]
  if (numeric && (!Number.isFinite(parameters[numeric]) || (!signed && Number(parameters[numeric]) < 0))) return { ok: false, reason: 'NUMBER_REQUIRED', key: numeric }
  if (choice && parameters[choice.key] !== undefined && !choice.values.some((item) => item === parameters[choice.key])) {
    return { ok: false, reason: 'INVALID_CHOICE', key: choice.key, values: choice.values }
  }
  return { ok: true, value: parameters }
}
