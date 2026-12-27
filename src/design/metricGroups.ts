/**
 * The five-axis readout. Crash · Recovery · Relative Alpha · Flow/Trend are
 * rendered as separate groups everywhere they appear — the Rotation inspector
 * and the Symbol Detail column share this mapping so they can never drift.
 *
 * This maps supplied fields onto rows. It computes nothing.
 */

import type { RecoveryAsset } from '@contracts/types'
import type { Metric } from '@/components/primitives'
import { INK, recoveryColor, takerColor } from './state'
import { hours, pct, percentile, price, ratio, sigma, signedPct, takerPct } from './format'

export interface MetricGroupSpec {
  title: string
  accent: string
  note?: string
  rows: Metric[]
}

const dir = (v: number | null) => (v === null ? INK.faint : v > 0 ? INK.up : v < 0 ? INK.down : INK.base)

export function metricGroups(a: RecoveryAsset, compact = false): MetricGroupSpec[] {
  const { crash, recovery, relative, flow, trend } = a
  const recInk = recoveryColor(recovery.recoveryPct)

  const crashRows: Metric[] = [
    { key: 'Drawdown', value: signedPct(crash.drawdownPct), color: INK.down },
    {
      key: 'Crash Z',
      value: sigma(crash.crashZ),
      color: INK.down,
      hint: 'Cross-sectional z-score of drawdown across the event universe.',
    },
    {
      key: 'Wick drawdown',
      value: signedPct(crash.wickDrawdownPct),
      color: INK.down,
      hint: 'To the deepest print. Never used as the recovery anchor.',
    },
    { key: 'Wick severity', value: crash.wickSeverity, color: INK.orange },
  ]
  if (!compact) {
    crashRows.splice(3, 0, { key: 'Structural low', value: price(crash.structuralLow) })
    crashRows.push({ key: 'Crash duration', value: hours(crash.crashDurationHours) })
  } else {
    crashRows.push({
      key: 'Wick / structural',
      value: `${price(crash.wickLow)} / ${price(crash.structuralLow)}`,
    })
  }

  const recoveryRows: Metric[] = [
    { key: 'Recovery', value: pct(recovery.recoveryPct), color: recInk },
    {
      key: 'Max recovery',
      value: pct(recovery.maxRecoveryPct),
      sub: recovery.maxRecoveryPct > recovery.recoveryPct ? 'gave back' : 'at high',
      color: recovery.maxRecoveryPct > recovery.recoveryPct ? INK.orange : recInk,
      hint: 'Best level reached since the structural low.',
    },
    {
      key: 'Percentile',
      value: percentile(recovery.recoveryPercentile),
      hint: 'Rank of this recovery within the computed universe, 0–100.',
    },
    { key: 'T50 / T80', value: `${hours(recovery.t50Hours)} / ${hours(recovery.t80Hours)}` },
    {
      key: 'Path efficiency',
      value: ratio(recovery.pathEfficiency),
      sub: compact ? undefined : 'net / travelled',
      color: recovery.pathEfficiency >= 0.7 ? INK.up : INK.orange,
      hint: 'Net displacement divided by total distance travelled since the low.',
    },
  ]

  const alphaRows: Metric[] = [
    { key: 'vs BTC', value: signedPct(relative.vsBtcPct), color: dir(relative.vsBtcPct) },
    { key: 'vs ETH', value: signedPct(relative.vsEthPct), color: dir(relative.vsEthPct) },
    {
      key: 'vs Sector',
      value: signedPct(relative.vsSectorPct),
      sub: compact ? undefined : a.sector,
      color: dir(relative.vsSectorPct),
    },
    {
      key: 'Deleveraging alpha',
      value: signedPct(relative.deleveragingAlphaPct),
      color: dir(relative.deleveragingAlphaPct),
      hint: 'Recovery versus the universe median path. Provisional excess-recovery measure — see BACKEND_CONTRACT §6.',
    },
    { key: 'Alpha Z', value: sigma(relative.alphaZ), color: dir(relative.alphaZ) },
  ]

  const flowRows: Metric[] = [
    {
      key: 'Volume Z',
      value: sigma(flow.volumeZ),
      sub: compact ? undefined : 'vs pre-event',
      color: flow.volumeZ === null ? INK.faint : flow.volumeZ >= 1.5 ? INK.up : INK.base,
      hint: 'Volume since the structural low against equal-length windows before the event.',
    },
    {
      key: 'Taker buy',
      value: takerPct(flow.takerBuyRatio),
      sub: compact ? undefined : 'since low',
      color: takerColor(flow.takerBuyRatio),
    },
    {
      key: 'vs EMA20',
      value: trend.aboveEma20 ? 'Above' : 'Below',
      sub: price(trend.ema20),
      color: trend.aboveEma20 ? INK.ema20 : INK.down,
    },
    {
      key: 'vs EMA200',
      value: trend.aboveEma200 ? 'Above' : 'Below',
      sub: price(trend.ema200),
      color: trend.aboveEma200 ? INK.ema200 : INK.down,
    },
    { key: 'EMA state', value: trend.state, color: INK.hi },
  ]

  return [
    { title: 'Crash', accent: INK.down, note: compact ? undefined : 'peak → structural low', rows: crashRows },
    { title: 'Recovery', accent: recInk, note: compact ? undefined : 'structural low = 0%', rows: recoveryRows },
    { title: 'Relative Alpha', accent: INK.amber, note: compact ? undefined : 'since crash low', rows: alphaRows },
    { title: 'Flow / Trend', accent: INK.ema20, rows: flowRows },
  ]
}
