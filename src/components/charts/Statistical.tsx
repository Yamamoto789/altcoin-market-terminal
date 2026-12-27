/**
 * Statistical charts (Recharts). Axis typography, grid weights and the
 * colour ramp are transcribed from the design canvas — a chart here has to
 * sit next to a data table without looking like it came from a different
 * product.
 */

import { useMemo, type ReactNode } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts'
import type { XAxisTickContentProps } from 'recharts'
import type {
  BreadthTimelinePoint,
  Distribution,
  MarketMapPoint,
  Quadrant,
  RecoveryPathPoint,
  RelativeStrengthSeries,
} from '@contracts/types'
import { INK, quadrantMeta, recoveryColor, sectorColor } from '@/design/state'
import { hours, pct, ratio, signedPct, utcDate, utcTime } from '@/design/format'
import { useI18n } from '@/i18n'

const AXIS_TICK = { fill: INK.faint, fontSize: 9.5, fontFamily: 'IBM Plex Mono, monospace' } as const
const AXIS_LINE = { stroke: INK.rule2 } as const

/**
 * A chart is one image to a screen reader, described by the figures it draws.
 * Recharts' own keyboard layer only drives tooltips, which these charts do not
 * have, so it is switched off rather than left as an empty tab stop.
 */
function Figure({ label, height, children }: { label: string; height: number | '100%'; children: ReactNode }) {
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Distribution histogram — recovery and crash severity
   ══════════════════════════════════════════════════════════════════════ */

const RECOVERY_RAMP = ['#7A3733', '#8A5030', '#8A6E28', '#256B52', '#43C892']
const CRASH_RAMP = ['#39424E', '#8A6E28', '#8A5030', '#8E3A35']

export function DistributionHistogram({
  distribution,
  kind,
  medianLabel,
  height = 196,
}: {
  distribution: Distribution
  kind: 'recovery' | 'crash'
  medianLabel: string
  height?: number
}) {
  const { tr } = useI18n()
  const ramp = kind === 'recovery' ? RECOVERY_RAMP : CRASH_RAMP
  const buckets = distribution.buckets

  const data = useMemo(
    () => buckets.map((b, i) => ({ i, ...b, fill: ramp[i] ?? ramp[ramp.length - 1] })),
    [buckets, ramp],
  )

  /**
   * The median marker sits at its true position INSIDE its bucket, not at the
   * bucket centre — that offset is the whole point of showing it. A numeric
   * x-axis is what makes the fractional placement possible.
   */
  const medianX = useMemo(() => {
    const m = Math.abs(distribution.median)
    const idx = buckets.findIndex((b) => {
      const lo = b.lower
      const hi = b.upper ?? Number.POSITIVE_INFINITY
      return m >= lo && m < hi
    })
    if (idx < 0) return null
    const b = buckets[idx]
    const hi = b.upper ?? b.lower * 1.5
    const frac = Math.min(1, Math.max(0, (m - b.lower) / Math.max(1e-9, hi - b.lower)))
    return idx - 0.5 + frac
  }, [buckets, distribution.median])

  return (
    <Figure
      label={`${medianLabel}. ${buckets.map((b) => `${b.key}: ${b.count}`).join(', ')}`}
      height={height}
    >
      <BarChart accessibilityLayer={false} data={data} margin={{ top: 22, right: 4, bottom: 30, left: 4 }} barCategoryGap={0}>
        <XAxis
          type="number"
          dataKey="i"
          domain={[-0.5, buckets.length - 0.5]}
          ticks={data.map((d) => d.i)}
          axisLine={AXIS_LINE}
          tickLine={false}
          interval={0}
          height={30}
          tick={(props: XAxisTickContentProps) => {
            const d = data[Number(props.payload?.value)]
            if (!d) return <g />
            return (
              <g transform={`translate(${Number(props.x)},${Number(props.y)})`}>
                <text
                  y={12}
                  textAnchor="middle"
                  fill={INK.dim}
                  fontSize={10}
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {d.key}
                </text>
                <text
                  y={26}
                  textAnchor="middle"
                  fill={INK.faint}
                  fontSize={9.5}
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {kind === 'crash' ? tr(d.severity ?? '') : `${d.pct.toFixed(1)}%`}
                </text>
              </g>
            )
          }}
        />
        <YAxis hide domain={[0, 'dataMax']} />
        <ReferenceLine y={0} stroke={INK.rule2} />
        <Bar
          dataKey="count"
          barSize={62}
          isAnimationActive={false}
          label={{
            position: 'top',
            fill: INK.hi,
            fontSize: 12,
            fontWeight: 500,
            fontFamily: 'IBM Plex Mono, monospace',
            offset: 7,
          }}
        >
          {data.map((d) => (
            <Cell key={d.key} fill={d.fill} />
          ))}
        </Bar>
        {medianX !== null ? (
          <ReferenceLine
            x={medianX}
            stroke={INK.amber}
            strokeDasharray="3 2"
            label={{
              value: medianLabel,
              position: 'insideTopLeft',
              fill: INK.amber,
              fontSize: 9.5,
              fontFamily: 'IBM Plex Mono, monospace',
              offset: 6,
            }}
          />
        ) : null}
      </BarChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Breadth timeline — 48h, three series, phase shading
   ══════════════════════════════════════════════════════════════════════ */

const PHASE_TINT: Record<string, string> = {
  DELEVERAGING: 'rgba(184,79,73,0.06)',
  EARLY_RECOVERY: 'rgba(206,122,69,0.05)',
  BROAD_RECOVERY: 'rgba(201,154,58,0.05)',
  ROTATION: 'rgba(67,200,146,0.05)',
  FOMO: 'transparent',
  RISK_OFF: 'rgba(184,79,73,0.06)',
}
const PHASE_SHORT: Record<string, string> = {
  DELEVERAGING: 'DELEVERAGING',
  EARLY_RECOVERY: 'EARLY REC',
  BROAD_RECOVERY: 'BROAD REC',
  ROTATION: 'ROTATION',
  FOMO: 'FOMO',
  RISK_OFF: 'RISK OFF',
}

export function BreadthTimeline({
  points,
  phases,
  height = 230,
}: {
  points: BreadthTimelinePoint[]
  phases: { regime: string; startedAt: number; endedAt: number | null }[]
  height?: number
}) {
  const { tr, locale } = useI18n()
  const t0 = points[0]?.t ?? 0
  const t1 = points[points.length - 1]?.t ?? 1

  // 6-hourly ticks on the wall clock, not evenly-spaced sample indices.
  const ticks = useMemo(() => {
    const out: number[] = []
    const first = Math.ceil(t0 / 3600_000) * 3600_000
    for (let t = first; t <= t1; t += 3600_000) {
      if (new Date(t).getUTCHours() % 6 === 0) out.push(t)
    }
    return out
  }, [t0, t1])

  const visible = phases.filter((p) => (p.endedAt ?? t1) > t0 && p.startedAt < t1)
  const latest = points.at(-1)

  return (
    <Figure
      label={`${tr('Breadth Timeline · 48h')}. ${tr('NOW')}: > EMA20 ${pct(latest?.aboveEma20Pct, 1)}, > EMA200 ${pct(latest?.aboveEma200Pct, 1)}, ${tr('Recovery')} > 50% ${pct(latest?.recoveryGt50Pct, 1)}`}
      height={height}
    >
      <LineChart accessibilityLayer={false} data={points} margin={{ top: 14, right: 8, bottom: 8, left: 0 }}>
        {visible.map((p) => (
          <ReferenceArea
            key={p.regime + p.startedAt}
            x1={Math.max(t0, p.startedAt)}
            x2={Math.min(t1, p.endedAt ?? t1)}
            fill={PHASE_TINT[p.regime] ?? 'transparent'}
            stroke="none"
            label={{
              value: tr(PHASE_SHORT[p.regime] ?? p.regime),
              position: 'insideTopLeft',
              fill: INK.faint,
              fontSize: 9.5,
              fontFamily: 'IBM Plex Mono, monospace',
              offset: 6,
            }}
          />
        ))}
        {[0, 25, 50, 75, 100].map((v) => (
          <ReferenceLine key={v} y={v} stroke={INK.grid} />
        ))}
        <XAxis
          type="number"
          dataKey="t"
          domain={[t0, t1]}
          ticks={ticks}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={AXIS_TICK}
          tickFormatter={(t: number) => {
            const day = new Date(t)
            if (day.getUTCHours() !== 0) return utcTime(t)
            return locale === 'zh-TW' ? `${day.getUTCMonth() + 1}月${day.getUTCDate()}日` : utcDate(t)
          }}
          height={22}
        />
        <YAxis
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          axisLine={false}
          tickLine={false}
          tick={AXIS_TICK}
          width={34}
          tickFormatter={(v: number) => `${v}%`}
        />
        <Line
          type="monotone"
          dataKey="aboveEma20Pct"
          stroke={INK.ema20}
          strokeWidth={1.4}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="aboveEma200Pct"
          stroke={INK.ema200}
          strokeWidth={1.4}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="recoveryGt50Pct"
          stroke={INK.up}
          strokeWidth={1.4}
          dot={false}
          isAnimationActive={false}
        />
        <ReferenceLine
          x={t1}
          stroke={INK.amber}
          label={{
            value: tr('NOW'),
            position: 'insideTopRight',
            fill: INK.amber,
            fontSize: 9.5,
            fontFamily: 'IBM Plex Mono, monospace',
          }}
        />
      </LineChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Relative strength — everything normalised to 100 at the crash low
   ══════════════════════════════════════════════════════════════════════ */

export const RS_COLORS = { btc: '#B8925A', eth: '#7A6FA8', sector: '#5B6470' } as const

export function RelativeStrengthChart({
  series,
  symbolColor,
  height = 112,
  showAxis = true,
}: {
  series: RelativeStrengthSeries
  symbolColor: string
  height?: number
  showAxis?: boolean
}) {
  const { tr } = useI18n()
  const data = useMemo(
    () =>
      series.t.map((t, i) => ({
        t,
        symbol: series.symbol[i],
        btc: series.btc[i],
        eth: series.eth[i],
        sector: series.sectorMedian[i],
      })),
    [series],
  )
  // A null is an unmeasured bar: it leaves a gap in its line and must not drag
  // the axis to zero.
  const all = [...series.symbol, ...series.btc, ...series.eth, ...series.sectorMedian, 100]
    .filter((value): value is number => value !== null)
  const lo = Math.min(...all) - 2
  const hi = Math.max(...all) + 2

  return (
    <Figure
      label={`${tr('Relative Strength · from crash low = 100')}: ${ratio(series.symbol.at(-1), 1)}, BTC ${ratio(series.btc.at(-1), 1)}, ETH ${ratio(series.eth.at(-1), 1)}, ${tr('Sector')} ${ratio(series.sectorMedian.at(-1), 1)}`}
      height={height}
    >
      <LineChart accessibilityLayer={false} data={data} margin={{ top: 8, right: 6, bottom: 4, left: 0 }}>
        <ReferenceLine y={100} stroke="#3A434F" strokeDasharray="3 3" />
        <XAxis type="number" dataKey="t" domain={['dataMin', 'dataMax']} hide />
        <YAxis
          domain={[lo, hi]}
          axisLine={false}
          tickLine={false}
          tick={showAxis ? { ...AXIS_TICK, fontSize: 9.5 } : false}
          width={showAxis ? 30 : 4}
          tickFormatter={(v: number) => v.toFixed(0)}
        />
        <Line dataKey="sector" stroke={RS_COLORS.sector} strokeWidth={1.3} dot={false} isAnimationActive={false} />
        <Line dataKey="eth" stroke={RS_COLORS.eth} strokeWidth={1.3} dot={false} isAnimationActive={false} />
        <Line dataKey="btc" stroke={RS_COLORS.btc} strokeWidth={1.3} dot={false} isAnimationActive={false} />
        <Line dataKey="symbol" stroke={symbolColor} strokeWidth={2} dot={false} isAnimationActive={false} />
      </LineChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Recovery path — speed, not just the final percentage
   ══════════════════════════════════════════════════════════════════════ */

export function RecoveryPathChart({
  path,
  milestones,
  recoveryPct,
  height = 112,
}: {
  path: RecoveryPathPoint[]
  milestones: { level: 25 | 50 | 80 | 100; hours: number | null }[]
  recoveryPct: number
  height?: number
}) {
  const { tr } = useI18n()
  const color = recoveryColor(recoveryPct)
  const peak = Math.max(115, ...path.map((p) => p.recoveryPct)) + 6
  const maxH = path.length ? path[path.length - 1].hoursSinceLow : 24
  const ticks = [0, 6, 12, 18, 24].filter((h) => h <= maxH)

  return (
    <Figure
      label={`${tr('Recovery Path')}: ${pct(recoveryPct)}. ${milestones.map((m) => `T${m.level} ${hours(m.hours)}`).join(', ')}`}
      height={height}
    >
      <AreaChart accessibilityLayer={false} data={path} margin={{ top: 8, right: 8, bottom: 2, left: 0 }}>
        <defs>
          <linearGradient id="ari-recovery-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.16} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        {([100, 80, 50, 25] as const).map((v) => (
          <ReferenceLine
            key={v}
            y={v}
            stroke={v === 100 ? '#3A434F' : INK.rule}
            strokeDasharray="2 3"
            label={{
              value: `R${v}`,
              position: 'left',
              fill: recoveryPct >= v ? INK.dim : INK.off,
              fontSize: 9.5,
              fontFamily: 'IBM Plex Mono, monospace',
            }}
          />
        ))}
        <XAxis
          type="number"
          dataKey="hoursSinceLow"
          domain={[0, maxH]}
          ticks={ticks}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={{ ...AXIS_TICK, fontSize: 9.5 }}
          tickFormatter={(h: number) => `${h}h`}
          height={18}
        />
        <YAxis domain={[0, peak]} hide width={26} />
        <Area
          type="monotone"
          dataKey="recoveryPct"
          stroke={color}
          strokeWidth={1.8}
          fill="url(#ari-recovery-fill)"
          isAnimationActive={false}
        />
        {milestones
          .filter((m) => m.hours !== null)
          .map((m) => (
            <ReferenceDot
              key={m.level}
              x={m.hours as number}
              y={m.level}
              r={3}
              fill="#080A0D"
              stroke={recoveryColor(m.level)}
              strokeWidth={1.5}
              label={{
                value: `T${m.level}`,
                position: 'top',
                fill: recoveryColor(m.level),
                fontSize: 9.5,
                fontFamily: 'IBM Plex Mono, monospace',
              }}
            />
          ))}
      </AreaChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Market map — recovery percentile × deleveraging alpha
   ══════════════════════════════════════════════════════════════════════ */

interface BubbleDatum extends MarketMapPoint {
  fill: string
  selected: boolean
  labelled: boolean
}

const QUADRANT_BOX: Record<Quadrant, { x1: number; x2: number; y1: number; y2: number; fill: string }> =
  {
    LEADER: { x1: 50, x2: 100, y1: 0, y2: 20, fill: 'rgba(67,200,146,0.030)' },
    EARLY_TURN: { x1: 0, x2: 50, y1: 0, y2: 20, fill: 'rgba(91,147,196,0.028)' },
    MARKET_BETA: { x1: 50, x2: 100, y1: -20, y2: 0, fill: 'rgba(201,154,58,0.022)' },
    LAGGARD: { x1: 0, x2: 50, y1: -20, y2: 0, fill: 'rgba(184,79,73,0.028)' },
  }

const QUADRANT_LABEL: Record<Quadrant, { x: number; y: number; anchor: 'start' | 'end'; ink: string }> =
  {
    EARLY_TURN: { x: 2, y: 18.4, anchor: 'start', ink: '#5B86A8' },
    LEADER: { x: 98, y: 18.4, anchor: 'end', ink: '#3F9474' },
    LAGGARD: { x: 2, y: -18.4, anchor: 'start', ink: '#B56A64' },
    MARKET_BETA: { x: 98, y: -18.4, anchor: 'end', ink: '#9A7D3C' },
  }

export function MarketMapScatter({
  points,
  selected,
  colorBy,
  onSelect,
}: {
  points: MarketMapPoint[]
  selected: string | null
  colorBy: 'EMA State' | 'Sector'
  onSelect: (symbol: string) => void
}) {
  const { tr } = useI18n()
  const emaInk: Record<string, string> = {
    LEADER: '#5FE2B0',
    TREND_RECOVERED: '#3EB88C',
    HOLDING_EMA200: '#579E87',
    RECLAIM: '#74ADDA',
    TESTING_EMA200: '#D2AB4E',
    EMA200_REJECTED: '#DC8A55',
    BOUNCE: '#8A94A2',
    BROKEN: '#D2665F',
  }

  const data: BubbleDatum[] = useMemo(
    () =>
      points.map((p) => ({
        ...p,
        fill: colorBy === 'Sector' ? sectorColor(p.sector) : (emaInk[p.emaState] ?? '#8A94A2'),
        selected: p.symbol === selected,
        labelled: p.size >= 150e6 || p.symbol === selected,
      })),
    // emaInk is a module-stable literal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, colorBy, selected],
  )

  const maxSize = Math.max(...points.map((p) => p.size), 1)
  const chosen = points.find((p) => p.symbol === selected)

  return (
    <Figure
      label={`${tr('Recovery × Alpha Cross-Section')}: ${points.length}. ${chosen ? `${tr('Selected')} ${chosen.symbol}, P${chosen.x.toFixed(0)}, ${signedPct(chosen.y)}` : ''}`}
      height="100%"
    >
      <ScatterChart accessibilityLayer={false} margin={{ top: 22, right: 24, bottom: 34, left: 8 }}>
        {(Object.keys(QUADRANT_BOX) as Quadrant[]).map((q) => {
          const box = QUADRANT_BOX[q]
          return (
            <ReferenceArea
              key={q}
              x1={box.x1}
              x2={box.x2}
              y1={box.y1}
              y2={box.y2}
              fill={box.fill}
              stroke="none"
            />
          )
        })}
        {[0, 25, 75, 100].map((x) => (
          <ReferenceLine key={`x${x}`} x={x} stroke="#151A20" />
        ))}
        {[-20, -10, 10, 20].map((y) => (
          <ReferenceLine key={`y${y}`} y={y} stroke="#151A20" />
        ))}
        <ReferenceLine x={50} stroke="#39424E" />
        <ReferenceLine y={0} stroke="#39424E" />
        {(Object.keys(QUADRANT_LABEL) as Quadrant[]).map((q) => {
          const l = QUADRANT_LABEL[q]
          return (
            <ReferenceDot
              key={`lbl-${q}`}
              x={l.x}
              y={l.y}
              r={0}
              label={{
                value: quadrantMeta(q).label,
                position: l.anchor === 'start' ? 'right' : 'left',
                fill: l.ink,
                fontSize: 11,
                fontWeight: 500,
                letterSpacing: '0.14em',
                fontFamily: 'IBM Plex Mono, monospace',
              }}
            />
          )
        })}
        <XAxis
          type="number"
          dataKey="x"
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={AXIS_TICK}
          tickFormatter={(v: number) => `P${v}`}
          height={34}
          label={{
            value: 'RECOVERY PERCENTILE',
            position: 'insideBottom',
            offset: -18,
            fill: INK.dim,
            fontSize: 10,
            letterSpacing: '0.12em',
            fontFamily: 'IBM Plex Sans, sans-serif',
          }}
        />
        <YAxis
          type="number"
          dataKey="y"
          domain={[-20, 20]}
          ticks={[-20, -10, 0, 10, 20]}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={AXIS_TICK}
          tickFormatter={(v: number) => (v > 0 ? `+${v}%` : `${v}%`)}
          width={44}
          label={{
            value: 'DELEVERAGING ALPHA %',
            angle: -90,
            position: 'insideLeft',
            fill: INK.dim,
            fontSize: 10,
            letterSpacing: '0.12em',
            fontFamily: 'IBM Plex Sans, sans-serif',
            style: { textAnchor: 'middle' },
          }}
        />
        <ZAxis type="number" dataKey="size" range={[60, 900]} domain={[0, maxSize]} />
        <Scatter
          data={data}
          isAnimationActive={false}
          shape={(props: unknown) => {
            const p = props as { cx: number; cy: number; payload: BubbleDatum; size?: number }
            const d = p.payload
            const r = 5 + Math.sqrt(d.size / maxSize) * 15
            return (
              <g className="dot" onClick={() => onSelect(d.symbol)}>
                <circle
                  cx={p.cx}
                  cy={p.cy}
                  r={r}
                  fill={d.fill + (d.selected ? 'E6' : '55')}
                  stroke={d.selected ? INK.hi : d.fill}
                  strokeWidth={d.selected ? 1.8 : 1}
                />
                <text
                  x={p.cx}
                  y={p.cy - r - 5}
                  textAnchor="middle"
                  fill={d.selected ? INK.hi : INK.dim}
                  fontSize={d.selected ? 11 : 9.5}
                  fontFamily="IBM Plex Mono, monospace"
                  opacity={d.labelled ? 1 : 0.75}
                  pointerEvents="none"
                >
                  {d.base}
                </text>
              </g>
            )
          }}
        />
      </ScatterChart>
    </Figure>
  )
}
