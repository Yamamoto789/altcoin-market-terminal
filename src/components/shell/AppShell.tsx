/**
 * The frame every screen sits in: 40px top bar, 176px nav rail, 24px status
 * bar. Fixed heights — the canvas is drawn against them, and the data area
 * takes whatever is left.
 */

import { useCallback, type KeyboardEvent, type ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { BrandMark } from '@/components/primitives/Icon'
import { Label } from '@/components/primitives'
import { Badge } from '@/components/primitives'
import { useClock, useFeedStatus } from '@/data/repository'
import { useRepository } from '@/data/repository'
import { usePollingSnapshot } from '@/data/hooks'
import { useAppData } from '@/data/app-state'
import { useI18n, type Locale } from '@/i18n'
import { regimeClass, regimeLabel, INK } from '@/design/state'
import { duration, utcClock } from '@/design/format'

/* ── nav rail ──────────────────────────────────────────────────────── */

interface NavItem {
  label: 'shell.overview' | 'shell.marketStructure' | 'shell.rotation' | 'shell.marketMap' | 'shell.basis' | 'shell.funding' | 'shell.arbitrage' | 'shell.watchlist' | 'shell.alerts' | 'shell.venueHealth' | 'shell.operations'
  to: string
  hint?: string
  soon?: boolean
}

const NAV_GROUPS: { group: 'shell.market' | 'shell.relativeValue' | 'shell.workspace' | 'shell.system'; items: NavItem[] }[] = [
  {
    group: 'shell.market',
    items: [
      { label: 'shell.overview', to: '/overview' },
      { label: 'shell.marketStructure', to: '/market-structure' },
      { label: 'shell.rotation', to: '/rotation' },
      { label: 'shell.marketMap', to: '/map' },
    ],
  },
  {
    group: 'shell.relativeValue',
    items: [
      { label: 'shell.basis', to: '/basis' },
      { label: 'shell.funding', to: '/funding' },
      { label: 'shell.arbitrage', to: '/arbitrage' },
    ],
  },
  {
    group: 'shell.workspace',
    items: [
      { label: 'shell.watchlist', to: '/watchlist' },
      { label: 'shell.alerts', to: '/alerts' },
    ],
  },
  { group: 'shell.system', items: [
    { label: 'shell.venueHealth', to: '/venues' },
    { label: 'shell.operations', to: '/operations' },
  ] },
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
  const { t } = useI18n()
  const counts: Partial<Record<NavItem['label'], string>> = {
    'shell.rotation': universeSize ? String(universeSize) : undefined,
    'shell.watchlist': String(watchCount),
  }
  return (
    <nav className="flex w-[176px] shrink-0 flex-col border-r border-rule-2 bg-panel">
      {NAV_GROUPS.map(({ group, items }, gi) => (
        <div key={group}>
          <div className="grp" style={gi === 0 ? { paddingTop: 10 } : undefined}>
            {t(group)}
          </div>
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => cn('nav', isActive && 'on', item.soon && 'soon')}
            >
              <span className="block h-[3px] w-[3px] bg-current opacity-60" />
              <span className="flex-1">{t(item.label)}</span>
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
  const { t } = useI18n()
  return (
    <div className="border-t border-rule px-3 py-[10px]">
      <Label className="mb-[7px] block">{t('shell.chartLegend')}</Label>
      <div className="flex flex-col gap-[5px]">
        <div className="flex items-center gap-[7px]">
          <span className="block h-[2px] w-[14px]" style={{ background: INK.ema20 }} />
          <span className="n text-[9.5px] text-ink-2">EMA20 · {t('shell.structure')}</span>
        </div>
        <div className="flex items-center gap-[7px]">
          <span className="block h-[2px] w-[14px]" style={{ background: INK.ema200 }} />
          <span className="n text-[9.5px] text-ink-2">EMA200 · {t('shell.regime')}</span>
        </div>
      </div>
    </div>
  )
}

/* ── top bar ───────────────────────────────────────────────────────── */

function LanguageSelector() {
  const { locale, setLocale, t } = useI18n()
  const locales: Locale[] = ['en', 'zh-TW']
  const chooseWithArrow = (event: KeyboardEvent<HTMLButtonElement>, current: Locale) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = current === 'en' ? 'zh-TW' : 'en'
    setLocale(next)
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`button[data-locale="${next}"]`)
      ?.focus()
  }
  return (
    <div
      className="flex h-full items-center gap-0.5 border-l border-rule px-3"
      role="group"
      aria-label={t('shell.interfaceLanguage')}
    >
      {locales.map((item, index) => (
        <span key={item} className="contents">
          {index ? <span className="n text-[10px] text-[#2F3742]">|</span> : null}
          <button
            type="button"
            className={`lang ${locale === item ? 'on' : ''}`}
            aria-pressed={locale === item}
            data-locale={item}
            onKeyDown={(event) => chooseWithArrow(event, item)}
            onClick={() => setLocale(item)}
          >
            {item === 'en' ? 'EN' : '繁中'}
          </button>
        </span>
      ))}
    </div>
  )
}

function TopBar({ module, extra }: { module: string; extra?: ReactNode }) {
  const { state, event, eventSnapshot, health, lastPolledAt } = useAppData()
  const { t, tr } = useI18n()
  const feed = useFeedStatus()
  const repository = useRepository()
  const venueRun = useCallback(() => repository.getVenueStatus!(), [repository])
  const venues = usePollingSnapshot(venueRun, 'shell:venues', 30_000, Boolean(repository.getVenueStatus))
  const venueRows = venues.data ?? []
  const healthyVenues = venueRows.filter((row) => row.health.state === 'CONNECTED').length
  // The clock advances from the repository's own compute time, not from wall
  // clock — otherwise the header drifts away from the data it labels.
  const anchor = eventSnapshot?.computedAt ?? health?.computedAt ?? lastPolledAt
  const now = useClock(anchor)

  const feedInk =
    feed.state === 'CONNECTED' ? INK.up : feed.state === 'STALE' ? INK.amber : INK.down
  const feedText =
    feed.state === 'CONNECTED'
      ? `binance-futures · ${t('shell.live')} · ${feed.latencyMs}ms`
      : feed.state === 'STALE'
        ? `${t('shell.stale')} · ${Math.round(feed.ageMs / 1000)}s`
        : `${t('shell.disconnected')} · ${t('common.retry')} ${feed.attempt}/${feed.maxAttempts}`

  const eventText = state === 'ACTIVE_EVENT'
    ? event?.id ?? t('shell.unknown')
    : state === 'NO_ACTIVE_EVENT'
      ? t('shell.none')
      : t('shell.unknown')
  const modelText = state === 'ACTIVE_EVENT'
    ? t('shell.active')
    : state === 'NO_ACTIVE_EVENT'
      ? t('shell.inactive')
      : state === 'INITIALIZING'
        ? t('shell.initializing')
        : t('shell.unknown')
  const statusBadge = state === 'ACTIVE_EVENT' ? 'b-trend' : state === 'INITIALIZING' ? 'b-load' : state === 'ERROR' ? 'b-err' : 'b-none'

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
      <div className="h-4 w-px bg-rule-2" />
      <div className="flex items-center gap-[7px] px-[14px]">
        <Label>{t('shell.event')}</Label>
        {state === 'ACTIVE_EVENT' ? (
          <span className="n text-[11px] text-ink">{eventText}</span>
        ) : (
          <Badge variant={statusBadge}>{eventText}</Badge>
        )}
      </div>
      <div className="h-4 w-px bg-rule-2" />
      <div className="flex items-center gap-2 px-[14px]">
        <Label>{t('shell.venues')}</Label>
        <Badge variant={healthyVenues === venueRows.length && venueRows.length ? 'b-monitor' : 'b-mild'}>
          {venueRows.length ? `${healthyVenues} / ${venueRows.length}` : '—'}
        </Badge>
      </div>
      <div className="h-4 w-px bg-rule-2" />
      <div className="flex items-center gap-2 px-[14px]">
        <Label>{t('shell.recoveryModel')}</Label>
        {state === 'ACTIVE_EVENT' && event ? (
          <>
            <Badge variant={regimeClass(event.regime)} style={{ fontSize: 9 }}>
              {tr(regimeLabel(event.regime))}
            </Badge>
            <span className="n text-[10px] text-ink-3">
              {now === null ? '—' : duration(now - event.regimeSince)}
            </span>
          </>
        ) : <Badge variant={statusBadge}>{modelText}</Badge>}
      </div>
      {extra}
      <div className="flex-1" />
      <LanguageSelector />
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
  const { event, health } = useAppData()
  const { locale } = useI18n()
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-bg" data-locale={locale}>
      <TopBar module={module} extra={topExtra} />
      <div className="flex min-h-0 flex-1">
        <NavRail
          universeSize={event?.universeSize ?? health?.universe.discovered}
          watchCount={watchCount}
          footer={navFooter}
        />
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">{children}</main>
      </div>
      <StatusBar fields={status} keys={keys} />
    </div>
  )
}
