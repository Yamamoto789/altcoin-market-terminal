/**
 * The frame every screen sits in: 40px top bar, 176px nav rail, 24px status
 * bar. Fixed heights — the canvas is drawn against them, and the data area
 * takes whatever is left.
 */

import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { BrandMark, Icon } from '@/components/primitives/Icon'
import { Label } from '@/components/primitives'
import { Badge } from '@/components/primitives'
import { useActiveEvent } from '@/data/hooks'
import { useClock, useFeedStatus } from '@/data/repository'
import { regimeClass, regimeLabel, INK } from '@/design/state'
import { duration, utcClock } from '@/design/format'

/* ── nav rail ──────────────────────────────────────────────────────── */

interface NavItem {
  label: string
  to: string
  hint?: string
  soon?: boolean
}

const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: 'Event Analytics',
    items: [
      { label: 'Overview', to: '/overview' },
      { label: 'Rotation', to: '/rotation' },
      { label: 'Market Map', to: '/map' },
    ],
  },
  {
    group: 'Alpha Engines',
    items: [
      { label: 'Relative Value', to: '/relative-value', hint: 'Q4', soon: true },
      { label: 'Arbitrage', to: '/arbitrage', hint: 'Q4', soon: true },
    ],
  },
  {
    group: 'Workspace',
    items: [
      { label: 'Watchlist', to: '/watchlist' },
      { label: 'Alerts', to: '/alerts', hint: 'Q4', soon: true },
    ],
  },
]

function NavRail({
  universeSize,
  watchCount,
  footer,
}: {
  universeSize?: number
  watchCount: number
  footer?: ReactNode
}) {
  const counts: Record<string, string | undefined> = {
    Rotation: universeSize ? String(universeSize) : undefined,
    Watchlist: String(watchCount),
  }
  return (
    <nav className="flex w-[176px] shrink-0 flex-col border-r border-rule-2 bg-panel">
      {NAV_GROUPS.map(({ group, items }, gi) => (
        <div key={group}>
          <div className="grp" style={gi === 0 ? { paddingTop: 10 } : undefined}>
            {group}
          </div>
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => cn('nav', isActive && 'on', item.soon && 'soon')}
            >
              <span className="block h-[3px] w-[3px] bg-current opacity-60" />
              <span className="flex-1">{item.label}</span>
              {item.soon ? (
                <Badge variant="b-mild" style={{ fontSize: 7.5, padding: '2px 3px' }}>
                  {item.hint}
                </Badge>
              ) : counts[item.label] ? (
                <span className="n text-[9px] text-ink-3">{counts[item.label]}</span>
              ) : null}
            </NavLink>
          ))}
        </div>
      ))}
      <div className="flex-1" />
      {footer ?? <ChartLegendFooter />}
    </nav>
  )
}

function ChartLegendFooter() {
  return (
    <div className="border-t border-rule px-3 py-[10px]">
      <Label className="mb-[7px] block">Chart Legend</Label>
      <div className="flex flex-col gap-[5px]">
        <div className="flex items-center gap-[7px]">
          <span className="block h-[2px] w-[14px]" style={{ background: INK.ema20 }} />
          <span className="n text-[9.5px] text-ink-2">EMA20 · structure</span>
        </div>
        <div className="flex items-center gap-[7px]">
          <span className="block h-[2px] w-[14px]" style={{ background: INK.ema200 }} />
          <span className="n text-[9.5px] text-ink-2">EMA200 · regime</span>
        </div>
      </div>
    </div>
  )
}

/* ── top bar ───────────────────────────────────────────────────────── */

function TopBar({ module, extra }: { module: string; extra?: ReactNode }) {
  const { data: event, snapshot } = useActiveEvent()
  const feed = useFeedStatus()
  // The clock advances from the repository's own compute time, not from wall
  // clock — otherwise the header drifts away from the data it labels.
  const now = useClock(snapshot?.computedAt ?? null)

  const feedInk =
    feed.state === 'CONNECTED' ? INK.up : feed.state === 'STALE' ? INK.amber : INK.down
  const feedText =
    feed.state === 'CONNECTED'
      ? `binance-futures · ${feed.latencyMs}ms`
      : feed.state === 'STALE'
        ? `stale ${Math.round(feed.ageMs / 1000)}s`
        : `disconnected · retry ${feed.attempt}/${feed.maxAttempts}`

  return (
    <header className="flex h-10 shrink-0 items-center border-b border-rule-2 bg-panel-2">
      <div className="flex h-full w-[176px] shrink-0 items-center gap-[9px] border-r border-rule-2 px-3">
        <BrandMark />
        <div>
          <div className="n text-[11px] leading-none font-semibold tracking-[0.16em] text-ink-hi">
            ARI
          </div>
          <div className="mt-[2px] font-sans text-[7.5px] leading-[1.3] tracking-[0.09em] text-ink-3">
            ROTATION INTEL
          </div>
        </div>
      </div>
      <div className="px-4 font-sans text-[11px] leading-none font-semibold tracking-[0.18em] text-ink-hi uppercase">
        {module}
      </div>
      {event ? (
        <>
          <div className="h-4 w-px bg-rule-2" />
          <div className="flex items-center gap-[7px] px-[14px]">
            <Label>Event</Label>
            <span className="n text-[11px] text-ink">{event.id}</span>
            <Icon name="chevronDown" size={8} color={INK.dim} width={1.4} />
          </div>
          <div className="h-4 w-px bg-rule-2" />
          <div className="flex items-center gap-2 px-[14px]">
            <Label>Regime</Label>
            <Badge variant={regimeClass(event.regime)} style={{ fontSize: 9 }}>
              {regimeLabel(event.regime)}
            </Badge>
            <span className="n text-[10px] text-ink-3">
              {now === null ? '—' : duration(now - event.regimeSince)}
            </span>
          </div>
        </>
      ) : null}
      {extra}
      <div className="flex-1" />
      <div className="flex h-full items-center gap-[7px] border-l border-rule px-4">
        <span className="block h-[5px] w-[5px] rounded-full" style={{ background: feedInk }} />
        <span className="n text-[10.5px] text-ink-2">{feedText}</span>
      </div>
      <div className="flex h-full items-center border-l border-rule px-4">
        <span className="n text-[11px] text-ink-hi">{now === null ? '—' : utcClock(now)}</span>
      </div>
    </header>
  )
}

/* ── status bar ────────────────────────────────────────────────────── */

export interface StatusField {
  key: string
  value: ReactNode
}
export interface KeyHint {
  key: string
  action: string
}

function StatusBar({ fields, keys }: { fields: StatusField[]; keys: KeyHint[] }) {
  return (
    <footer className="flex h-6 shrink-0 items-center border-t border-rule-2 bg-panel-2">
      {fields.map((f) => (
        <div key={f.key} className="flex h-full items-center gap-[6px] border-r border-rule px-[13px]">
          <Label>{f.key}</Label>
          <span className="n text-[10px] text-ink-2">{f.value}</span>
        </div>
      ))}
      <div className="flex-1" />
      <div className="flex items-center gap-3 px-[13px]">
        {keys.map((k) => (
          <div key={k.key + k.action} className="flex items-center gap-[5px]">
            <span className="kbd">{k.key}</span>
            <span className="font-sans text-[9.5px] leading-none text-ink-3">{k.action}</span>
          </div>
        ))}
      </div>
    </footer>
  )
}

/* ── shell ─────────────────────────────────────────────────────────── */

export function AppShell({
  module,
  topExtra,
  navFooter,
  status,
  keys,
  watchCount,
  children,
}: {
  module: string
  topExtra?: ReactNode
  navFooter?: ReactNode
  status: StatusField[]
  keys: KeyHint[]
  watchCount: number
  children: ReactNode
}) {
  const { data: event } = useActiveEvent()
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg">
      <TopBar module={module} extra={topExtra} />
      <div className="flex min-h-0 flex-1">
        <NavRail
          universeSize={event?.universeSize}
          watchCount={watchCount}
          footer={navFooter}
        />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</main>
      </div>
      <StatusBar fields={status} keys={keys} />
    </div>
  )
}
