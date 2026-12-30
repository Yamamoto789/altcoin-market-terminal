import { zhText } from '@/i18n/labels'
/**
 * Terminal primitives. Every one of these is drawn on the design canvas;
 * the sizes and colours here are transcribed, not invented.
 */

import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Icon } from './Icon'
import { INK } from '@/design/state'
import { useI18n } from '@/i18n'

const translated = (value: ReactNode, tr: (text: string) => string) =>
  typeof value === 'string' ? tr(value) : value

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
  const { tr } = useI18n()
  return (
    <div className={cn('ph', className)}>
      <h2 className="pt">{tr(title)}</h2>
      {right ?? (note ? <span className="n text-[9.5px] text-ink-3">{translated(note, tr)}</span> : null)}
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
  picked,
}: {
  title?: string
  note?: ReactNode
  right?: ReactNode
  children: ReactNode
  className?: string
  bodyClassName?: string
  style?: CSSProperties
  /** Published as `data-picked`; the compact inspector sheet is shown by it. */
  picked?: boolean
}) {
  return (
    <div className={cn('flex min-h-0 min-w-0 flex-col bg-panel', className)} style={style} data-picked={picked}>
      {title ? <PanelHeader title={title} note={note} right={right} /> : null}
      <div className={cn('flex min-h-0 flex-1 flex-col', bodyClassName)}>{children}</div>
    </div>
  )
}

export function SectionBand({
  title,
  rail,
  note,
}: {
  title: string
  rail: string
  note?: ReactNode
}) {
  const { tr } = useI18n()
  return (
    <div className="sec">
      <span className="sec-bar" style={{ background: rail }} />
      <h2 className="sec-k">{tr(title)}</h2>
      {note ? <span className="n ml-auto text-[9.5px] text-ink-3">{translated(note, tr)}</span> : null}
    </div>
  )
}

export function SectionRegion({
  rail,
  children,
  className,
}: {
  rail: string
  children: ReactNode
  className?: string
}) {
  return <div className={cn('sec-region', className)} style={{ '--section-rail': rail } as CSSProperties}>{children}</div>
}

/** Micro label — the uppercase 8.5px key used above every value. */
export function Label({ children, className, style, htmlFor }: {
  children: ReactNode
  className?: string
  style?: CSSProperties
  /** Names a form field; clicking the text then focuses it. */
  htmlFor?: string
}) {
  const { tr } = useI18n()
  const Tag = htmlFor ? 'label' : 'span'
  return (
    <Tag className={cn('lbl', className)} style={style} htmlFor={htmlFor}>
      {translated(children, tr)}
    </Tag>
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
  const { tr } = useI18n()
  return (
    <span className={cn('b', variant, className)} style={style} title={title ? tr(title) : undefined}>
      {translated(children, tr)}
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
  const { tr } = useI18n()
  return (
    <div
      className={cn(
        'flex flex-1 flex-col justify-center gap-[9px] border-l border-rule px-[14px] py-4',
        className,
      )}
    >
      <Label>{tr(label)}</Label>
      <span
        className="n leading-none tracking-[-0.01em]"
        style={{ fontSize: size, color: color ?? INK.hi }}
      >
        {value}
      </span>
      {sub ? <span className="n text-[9.5px] text-ink-3">{translated(sub, tr)}</span> : null}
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
  const { tr } = useI18n()
  return (
    <div className="mg">
      <div className="flex items-center justify-between border-b border-rule bg-[#0E1217] px-3 pt-[9px] pb-[7px]">
        <div className="flex items-center gap-[7px]">
          <span className="block h-[10px] w-[2px]" style={{ background: accent }} />
          <Label style={{ color: accent }}>{tr(title)}</Label>
        </div>
        {note ? <span className="n text-[9.5px] text-ink-3">{tr(note)}</span> : null}
      </div>
      {rows.map((r) => (
        <div className="mr" key={r.key} title={r.hint ? tr(r.hint) : undefined}>
          <span className="mk">{tr(r.key)}</span>
          <div className="flex items-baseline gap-2">
            {r.sub ? <span className="n text-[9.5px] text-ink-3">{translated(r.sub, tr)}</span> : null}
            <span className="mv" style={r.color ? { color: r.color } : undefined}>
              {translated(r.value, tr)}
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
  const { tr } = useI18n()
  return (
    <button
      type="button"
      className={cn('f', active && (quiet ? 'qon' : 'on'))}
      aria-pressed={active}
      onClick={onClick}
      title={title ? tr(title) : undefined}
    >
      {translated(children, tr)}
      {count !== undefined ? (
        <span className="ml-[6px]" style={{ color: active ? INK.hi : INK.faint }}>
          {count}
        </span>
      ) : null}
    </button>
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
  className,
}: {
  width: number
  height?: number
  value: number
  max?: number
  color: string
  midpoint?: boolean
  track?: string
  className?: string
}) {
  const w = Math.max(0, Math.min(1, value / max)) * width
  return (
    // The figure is always printed next to the bar.
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className={cn('block shrink-0', className)} aria-hidden="true">
      <rect x={0} y={0} width={width} height={height} fill={track} />
      <rect x={0} y={0} width={w} height={height} fill={color} />
      {midpoint ? <rect x={width / 2} y={0} width={1} height={height} fill="#2B333E" /> : null}
    </svg>
  )
}

/* ── async states ──────────────────────────────────────────────────── */

export function SkeletonRow({ widths, alt }: { widths: number[]; alt?: boolean }) {
  return (
    <div className="flex h-[26px] items-center gap-2 border-b border-[#0F1318] px-2" aria-hidden="true">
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
  const { tr } = useI18n()
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-[14px] px-10 py-8 compact:px-5">
      <Icon name={icon} size={34} color="#2F3946" width={1.3} />
      <div className="text-center">
        <div className="font-sans text-[13px] leading-none font-medium text-ink-hi">{tr(title)}</div>
        {body ? (
          <div className="mt-2 max-w-[460px] font-sans text-[11px] leading-[1.6] text-ink-3">
            {body}
          </div>
        ) : null}
      </div>
      {actions ? <div className="flex gap-2 compact:flex-wrap compact:justify-center">{actions}</div> : null}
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
  const { tr } = useI18n()
  return (
    <div role="alert" className="flex shrink-0 items-center gap-[11px] border-b border-[#4C2724] bg-[#190C0B] px-3 py-[10px]">
      <svg width="15" height="15" viewBox="0 0 15 15" className="shrink-0" aria-hidden="true">
        <circle cx="7.5" cy="7.5" r="6.6" stroke="#D2665F" fill="none" />
        <path d="M7.5 4 V8.4" stroke="#D2665F" strokeLinecap="round" />
        <circle cx="7.5" cy="10.9" r="0.85" fill="#D2665F" />
      </svg>
      <div className="flex-1 compact:min-w-0 compact:break-words">
        <div className="font-sans text-[11.5px] leading-none font-medium text-[#E08078]">{tr(title)}</div>
        {detail ? <div className="n mt-[5px] text-[10px] text-ink-2">{detail}</div> : null}
      </div>
      {action}
    </div>
  )
}

export function StaleRibbon({ since }: { since: string }) {
  const { locale } = useI18n()
  return (
    <div role="status" className="flex shrink-0 items-center gap-2 border-b border-rule bg-[#12100C] px-3 py-[6px]">
      <Badge variant="b-warn">{locale !== 'en' ? zhText(locale, '資料過期') : 'STALE'}</Badge>
      <span className="n text-[10px] text-ink-2">
        {locale !== 'en'
          ? (locale === 'zh-CN' ? `数据尚未更新，以下数值计算于 ${since}。` : `資料尚未更新，以下數值計算於 ${since}。`)
          : `The backend marks this snapshot stale. Figures below were computed ${since}.`}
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
  const { locale } = useI18n()
  return (
    <div className="flex items-center gap-[11px] border-b border-[#4C3E1D] bg-[#12100C] px-3 py-[9px] compact:flex-wrap">
      <Badge variant="b-warn">{requested - computed} {locale !== 'en' ? '排除' : 'EXCLUDED'}</Badge>
      <span className="n flex-1 text-[10.5px] text-ink-2">
        {locale !== 'en'
          ? (locale === 'zh-CN' ? `已计算 ${computed} / ${requested} 个标的，百分位仅依已完成计算的标的排名。` : `已計算 ${computed} / ${requested} 個標的，百分位僅依已完成計算的標的排名。`)
          : `${computed} of ${requested} symbols computed. Percentiles are ranked against the computed set only.`}
      </span>
      <span className="n text-[10px] text-ink-3">
        {reasons.map((r) => `${r.count} ${r.reason}`).join(' · ')}
      </span>
    </div>
  )
}
