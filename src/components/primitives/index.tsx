/**
 * Terminal primitives. Every one of these is drawn on the design canvas;
 * the sizes and colours here are transcribed, not invented.
 */

import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Icon } from './Icon'
import { INK } from '@/design/state'

/* ── panel chrome ──────────────────────────────────────────────────── */

export function PanelHeader({
  title,
  note,
  right,
  className,
}: {
  title: string
  note?: ReactNode
  right?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('ph', className)}>
      <span className="pt">{title}</span>
      {right ?? (note ? <span className="n text-[9.5px] text-ink-3">{note}</span> : null)}
    </div>
  )
}

export function Panel({
  title,
  note,
  right,
  children,
  className,
  bodyClassName,
  style,
}: {
  title?: string
  note?: ReactNode
  right?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  style?: CSSProperties
}) {
  return (
    <div className={cn('flex min-h-0 min-w-0 flex-col bg-panel', className)} style={style}>
      {title ? <PanelHeader title={title} note={note} right={right} /> : null}
      <div className={cn('flex min-h-0 flex-1 flex-col', bodyClassName)}>{children}</div>
    </div>
  )
}

/** Micro label — the uppercase 8.5px key used above every value. */
export function Label({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <span className={cn('lbl', className)} style={style}>
      {children}
    </span>
  )
}

/* ── state badge ───────────────────────────────────────────────────── */

export function Badge({
  variant,
  children,
  title,
  className,
  style,
}: {
  variant: string
  children: ReactNode
  title?: string
  className?: string
  style?: CSSProperties
}) {
  return (
    <span className={cn('b', variant, className)} style={style} title={title}>
      {children}
    </span>
  )
}

/* ── stat cell (event header, symbol header) ───────────────────────── */

export function StatCell({
  label,
  value,
  sub,
  color,
  size = 20,
  className,
}: {
  label: string
  value: ReactNode
  sub?: ReactNode
  color?: string
  size?: number
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex flex-1 flex-col justify-center gap-[9px] border-l border-rule px-[14px] py-4',
        className,
      )}
    >
      <Label>{label}</Label>
      <span
        className="n leading-none tracking-[-0.01em]"
        style={{ fontSize: size, color: color ?? INK.hi }}
      >
        {value}
      </span>
      {sub ? <span className="n text-[9.5px] text-ink-3">{sub}</span> : null}
    </div>
  )
}

/* ── metric group ──────────────────────────────────────────────────── */

export interface Metric {
  key: string
  value: ReactNode
  sub?: ReactNode
  color?: string
  hint?: string
}

export function MetricGroup({
  title,
  accent,
  note,
  rows,
}: {
  title: string
  accent: string
  note?: string
  rows: Metric[]
}) {
  return (
    <div className="mg">
      <div className="flex items-center justify-between border-b border-rule bg-[#0E1217] px-3 pt-[9px] pb-[7px]">
        <div className="flex items-center gap-[7px]">
          <span className="block h-[10px] w-[2px]" style={{ background: accent }} />
          <Label style={{ color: accent }}>{title}</Label>
        </div>
        {note ? <span className="n text-[9px] text-ink-3">{note}</span> : null}
      </div>
      {rows.map((r) => (
        <div className="mr" key={r.key} title={r.hint}>
          <span className="mk">{r.key}</span>
          <div className="flex items-baseline gap-2">
            {r.sub ? <span className="n text-[9px] text-ink-3">{r.sub}</span> : null}
            <span className="mv" style={r.color ? { color: r.color } : undefined}>
              {r.value}
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}

/* ── controls ──────────────────────────────────────────────────────── */

export function Chip({
  active,
  quiet,
  onClick,
  children,
  count,
  title,
}: {
  active?: boolean
  /** Quiet-active: used by quick filters so they never fight the sector row. */
  quiet?: boolean
  onClick?: () => void
  children: ReactNode
  count?: ReactNode
  title?: string
}) {
  return (
    <button
      type="button"
      className={cn('f', active && (quiet ? 'qon' : 'on'))}
      onClick={onClick}
      title={title}
    >
      {children}
      {count !== undefined ? (
        <span className="ml-[6px]" style={{ color: active ? INK.hi : INK.faint }}>
          {count}
        </span>
      ) : null}
    </button>
  )
}

/** Read-only control face. Interactive variants use the shadcn dropdown. */
export function SelectFace({
  label,
  value,
  dashed,
  icon,
}: {
  label: string
  value?: ReactNode
  dashed?: boolean
  icon?: ReactNode
}) {
  return (
    <div className="sel-ctl" style={dashed ? { borderStyle: 'dashed' } : undefined}>
      {icon}
      <Label>{label}</Label>
      {value !== undefined ? <span className="n text-[10.5px] text-ink">{value}</span> : null}
      {!dashed ? <Icon name="chevronDown" size={8} color={INK.dim} width={1.4} /> : null}
    </div>
  )
}

export function Kbd({ children }: { children: ReactNode }) {
  return <span className="kbd">{children}</span>
}

/* ── bars ──────────────────────────────────────────────────────────── */

/** Horizontal magnitude bar. SVG so the geometry is exact at any density. */
export function MiniBar({
  width,
  height = 8,
  value,
  max = 100,
  color,
  midpoint,
  track = INK.grid,
}: {
  width: number
  height?: number
  value: number
  max?: number
  color: string
  midpoint?: boolean
  track?: string
}) {
  const w = Math.max(0, Math.min(1, value / max)) * width
  return (
    <svg width={width} height={height} className="block shrink-0">
      <rect x={0} y={0} width={width} height={height} fill={track} />
      <rect x={0} y={0} width={w} height={height} fill={color} />
      {midpoint ? <rect x={width / 2} y={0} width={1} height={height} fill="#2B333E" /> : null}
    </svg>
  )
}

/* ── async states ──────────────────────────────────────────────────── */

export function SkeletonRow({ widths, alt }: { widths: number[]; alt?: boolean }) {
  return (
    <div className="flex h-[26px] items-center gap-2 border-b border-[#0F1318] px-2">
      {widths.map((w, i) => (
        <div
          key={i}
          className={alt ? 'sk2' : 'sk'}
          style={{ width: w, height: 9, marginLeft: i === 1 ? 'auto' : undefined }}
        />
      ))}
    </div>
  )
}

export function EmptyState({
  title,
  body,
  actions,
  icon = 'search',
}: {
  title: string
  body?: ReactNode
  actions?: ReactNode
  icon?: 'search' | 'watch' | 'event'
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-[14px] px-10 py-8">
      <Icon name={icon} size={34} color="#2F3946" width={1.3} />
      <div className="text-center">
        <div className="font-sans text-[13px] leading-none font-medium text-ink-hi">{title}</div>
        {body ? (
          <div className="mt-2 max-w-[460px] font-sans text-[11px] leading-[1.6] text-ink-3">
            {body}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex gap-2">{actions}</div> : null}
    </div>
  )
}

export function ErrorBanner({
  title,
  detail,
  action,
}: {
  title: string
  detail?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex items-center gap-[11px] border-b border-[#4C2724] bg-[#190C0B] px-3 py-[10px]">
      <svg width="15" height="15" viewBox="0 0 15 15" className="shrink-0" aria-hidden="true">
        <circle cx="7.5" cy="7.5" r="6.6" stroke="#D2665F" fill="none" />
        <path d="M7.5 4 V8.4" stroke="#D2665F" strokeLinecap="round" />
        <circle cx="7.5" cy="10.9" r="0.85" fill="#D2665F" />
      </svg>
      <div className="flex-1">
        <div className="font-sans text-[11.5px] leading-none font-medium text-[#E08078]">{title}</div>
        {detail ? <div className="n mt-[5px] text-[10px] text-ink-2">{detail}</div> : null}
      </div>
      {action}
    </div>
  )
}

export function StaleRibbon({ since }: { since: string }) {
  return (
    <div className="flex items-center gap-2 border-b border-rule bg-[#12100C] px-3 py-[6px]">
      <Badge variant="b-warn">STALE</Badge>
      <span className="n text-[10px] text-ink-2">
        Showing the last complete snapshot. Recovery metrics are frozen at {since}.
      </span>
    </div>
  )
}

/** Per-symbol failures never fail the page — they get counted and explained. */
export function CoverageWarning({
  computed,
  requested,
  reasons,
}: {
  computed: number
  requested: number
  reasons: { reason: string; count: number }[]
}) {
  return (
    <div className="flex items-center gap-[11px] border-b border-[#4C3E1D] bg-[#12100C] px-3 py-[9px]">
      <Badge variant="b-warn">{requested - computed} EXCLUDED</Badge>
      <span className="n flex-1 text-[10.5px] text-ink-2">
        {computed} of {requested} symbols computed. Percentiles are ranked against the computed set
        only.
      </span>
      <span className="n text-[10px] text-ink-3">
        {reasons.map((r) => `${r.count} ${r.reason}`).join(' · ')}
      </span>
    </div>
  )
}
