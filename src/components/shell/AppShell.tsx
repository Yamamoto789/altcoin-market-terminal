/**
 * The frame every screen sits in: 40px top bar, 176px nav rail, 24px status
 * bar. Fixed heights — the canvas is drawn against them, and the data area
 * takes whatever is left.
 *
 * Below 1200px the rail is a bottom tab bar, the top bar keeps the title and
 * the language, and the status fields move to the end of the page.
 */

import { useEffect, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { PublicTicker } from '../PublicTicker'
import { NavLink } from 'react-router-dom'
import { cn } from '@/lib/utils'
import { BrandMark, Icon, type IconName } from '@/components/primitives/Icon'
import { Badge, ErrorBanner, Label } from '@/components/primitives'
import { RetryButton } from '@/components/SnapshotNotice'
import { useClock, useDataSource, useFeedStatus, useRepository } from '@/data/repository'
import { usePollingSnapshot } from '@/data/hooks'
import { useAppData, useEventVerdict, useFeedHealth } from '@/data/app-state'
import type { FeedHealth } from '@/data/freshness'
import { useWatchlist } from '@/data/watchlist'
import { useI18n, type Locale, type TranslationKey } from '@/i18n'
import { regimeClass, regimeLabel, INK } from '@/design/state'
import { DASH, duration, snapshotStamp, utcClock } from '@/design/format'

/* ── nav rail ──────────────────────────────────────────────────────── */

/** Only the public demo links here, so the name lives next to the link. */
const ORDER_BOOKS: Record<Locale, string> = { en: 'Order Books', 'zh-TW': '訂單簿', 'zh-CN': '订单簿' }

interface NavItem {
  label: 'orderBooks' | 'shell.overview' | 'shell.marketStructure' | 'shell.rotation' | 'shell.marketMap' | 'shell.eventHistory' | 'shell.basis' | 'shell.funding' | 'shell.arbitrage' | 'shell.watchlist' | 'shell.alerts' | 'shell.venueHealth' | 'shell.operations'
  to: string
  /** Drawn in the compact tab bar only. */
  icon: IconName
}

const NAV_GROUPS: { group: 'shell.market' | 'shell.relativeValue' | 'shell.workspace' | 'shell.system'; items: NavItem[] }[] = [
  {
    group: 'shell.market',
    items: [
      { label: 'shell.overview', to: '/overview', icon: 'chart' },
      { label: 'shell.marketStructure', to: '/market-structure', icon: 'split' },
      { label: 'shell.rotation', to: '/rotation', icon: 'rotation' },
      { label: 'shell.marketMap', to: '/map', icon: 'grid' },
      { label: 'shell.eventHistory', to: '/events', icon: 'event' },
    ],
  },
  {
    group: 'shell.relativeValue',
    items: [
      { label: 'shell.basis', to: '/basis', icon: 'columns' },
      { label: 'shell.funding', to: '/funding', icon: 'sort' },
      { label: 'shell.arbitrage', to: '/arbitrage', icon: 'expand' },
    ],
  },
  {
    group: 'shell.workspace',
    items: [
      { label: 'shell.watchlist', to: '/watchlist', icon: 'watch' },
      { label: 'shell.alerts', to: '/alerts', icon: 'alert' },
    ],
  },
  { group: 'shell.system', items: [
    { label: 'shell.venueHealth', to: '/venues', icon: 'venue' },
    { label: 'shell.operations', to: '/operations', icon: 'info' },
  ] },
]

const demoPaths = new Set(['/overview', '/rotation', '/map', '/events', '/watchlist'])
const demoGroups = NAV_GROUPS.map(group => ({
  ...group, items: group.items.filter(item => demoPaths.has(item.to)),
})).filter(group => group.items.length)
const publicGroups = demoGroups.map(({ group, items }) => ({
  group,
  items: items.flatMap((item): NavItem[] => item.to === '/map'
    ? [item, { label: 'orderBooks', to: '/books', icon: 'book' }]
    : [item]),
}))

function NavRail({ universeSize, footer }: { universeSize?: number; footer?: ReactNode }) {
  const { locale, t } = useI18n()
  const watchlist = useWatchlist()
  const source = useDataSource()
  const groups = source === 'live' ? NAV_GROUPS : source === 'public' ? publicGroups : demoGroups
  const counts: Partial<Record<NavItem['label'], string>> = {
    'shell.rotation': universeSize ? String(universeSize) : undefined,
    'shell.watchlist': watchlist.ready ? String(watchlist.symbols.length) : DASH,
  }
  return (
    <nav aria-label={t('shell.navigation')} className="rail flex w-[176px] shrink-0 flex-col border-r border-rule-2 bg-panel">
      {groups.map(({ group, items }, gi) => (
        <div key={group} role="group" aria-label={t(group)}>
          <div className="grp" aria-hidden="true" style={gi === 0 ? { paddingTop: 10 } : undefined}>
            {t(group)}
          </div>
          {items.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => cn('nav', isActive && 'on')}
            >
              <span className="m-hide block h-[3px] w-[3px] bg-current opacity-60" />
              <Icon name={item.icon} size={20} width={1.4} className="hidden compact:block" />
              <span className="flex-1 compact:flex-none">{item.label === 'orderBooks' ? ORDER_BOOKS[locale] : t(item.label)}</span>
              {counts[item.label] ? (
                <span className="m-hide n text-[10px] text-ink-3">{counts[item.label]}</span>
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
  const locales: Locale[] = ['en', 'zh-TW', 'zh-CN']
  const chooseWithArrow = (event: KeyboardEvent<HTMLButtonElement>, current: Locale) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const step = event.key === 'ArrowRight' ? 1 : -1
    const next = locales[(locales.indexOf(current) + step + locales.length) % locales.length]
    setLocale(next)
    event.currentTarget.closest('[role="group"]')
      ?.querySelector<HTMLButtonElement>(`button[data-locale="${next}"]`)
      ?.focus()
  }
  return (
    <div
      className="flex h-full items-center gap-0.5 border-l border-rule px-3 compact:px-1"
      role="group"
      aria-label={t('shell.interfaceLanguage')}
    >
      {locales.map((item, index) => (
        <span key={item} className="contents">
          {index ? <span className="m-hide n text-[10px] text-rule-2" aria-hidden="true">|</span> : null}
          <button
            type="button"
            className={`lang ${locale === item ? 'on' : ''}`}
            aria-pressed={locale === item}
            data-locale={item}
            onKeyDown={(event) => chooseWithArrow(event, item)}
            onClick={() => setLocale(item)}
          >
            {item === 'en' ? 'EN' : item === 'zh-TW' ? '繁中' : '简中'}
          </button>
        </span>
      ))}
    </div>
  )
}

/** Word and colour both carry the verdict; only a verified feed is green. */
const FEED_FACE: Record<FeedHealth, { label: TranslationKey; ink: string }> = {
  DEMO: { label: 'shell.demo', ink: INK.purple },
  CONNECTING: { label: 'shell.connecting', ink: INK.blue },
  LIVE: { label: 'shell.live', ink: INK.up },
  STALE: { label: 'shell.stale', ink: INK.amber },
  DEGRADED: { label: 'shell.degraded', ink: INK.orange },
  DISCONNECTED: { label: 'shell.disconnected', ink: INK.down },
}

function TopBar({ module, extra }: { module: string; extra?: ReactNode }) {
  const { state, event, eventSnapshot, health, lastPolledAt } = useAppData()
  const { t, tr } = useI18n()
  const feed = useFeedStatus()
  const feedHealth = useFeedHealth()
  const repository = useRepository()
  const venues = usePollingSnapshot(
    repository.getVenueStatus ? () => repository.getVenueStatus!() : undefined,
    'shell:venues',
    30_000,
    Boolean(repository.getVenueStatus),
  )
  const venueRows = venues.data ?? []
  const healthyVenues = venueRows.filter((row) => row.health.state === 'CONNECTED').length
  const dataAt = eventSnapshot?.computedAt ?? health?.computedAt ?? null
  const now = useClock(dataAt ?? lastPolledAt)

  // Each verdict carries the one number that explains it. The latency is the
  // backend's, so it is labelled as such and never as the exchange's.
  const feedDetail =
    feedHealth === 'LIVE' && feed?.state === 'CONNECTED'
      ? `API ${feed.latencyMs}ms`
      : feedHealth === 'STALE' && health?.computedAt != null && now !== null
        ? duration(now - health.computedAt)
        : feedHealth === 'DISCONNECTED' && feed?.state === 'DISCONNECTED'
          ? `${t('common.retry')} #${feed.attempt}`
          : null
  const feedInk = FEED_FACE[feedHealth].ink
  const feedText = [t(FEED_FACE[feedHealth].label), feedDetail].filter(Boolean).join(' · ')

  const verdict = useEventVerdict()
  const eventText = verdict === 'ACTIVE'
    ? event?.id ?? t('shell.unknown')
    : verdict === 'PENDING'
      ? health?.pendingEventId
      : verdict === 'NONE'
        ? t('shell.none')
        : t('shell.unknown')
  const modelText = verdict === 'PENDING'
    ? t('shell.pending')
    : verdict === 'NONE'
      ? t('shell.inactive')
      : state === 'INITIALIZING'
        ? t('shell.initializing')
        : t('shell.unknown')
  const statusBadge = verdict === 'PENDING' ? 'b-delev' : state === 'INITIALIZING' ? 'b-load' : state === 'ERROR' ? 'b-err' : verdict === 'UNKNOWN' ? 'b-warn' : 'b-none'

  return (
    <header className="topbar flex h-10 shrink-0 items-center border-b border-rule-2 bg-panel-2">
      <div className="flex h-full w-[176px] shrink-0 items-center gap-[9px] border-r border-rule-2 px-3 compact:w-auto compact:border-r-0 compact:pr-0">
        <BrandMark />
        <div className="m-hide">
          <div className="n text-[11px] leading-none font-semibold tracking-[0.16em] text-ink-hi">
            AMT
          </div>
          <div className="mt-[2px] font-sans text-[9.5px] leading-[1.2] text-ink-3">
            MARKET TERMINAL
          </div>
        </div>
      </div>
      <h1 className="px-4 font-sans text-[11px] leading-none font-semibold tracking-[0.18em] text-ink-hi uppercase compact:min-w-0 compact:flex-1 compact:truncate compact:px-3 compact:text-[14px] compact:tracking-[0.04em]">
        {module}
      </h1>
      <div className="m-hide h-4 w-px bg-rule-2" />
      <div className="m-hide flex items-center gap-[7px] px-[14px]">
        <Label>{t('shell.event')}</Label>
        {state === 'ACTIVE_EVENT' ? (
          <span className="n text-[11px] text-ink">{eventText}</span>
        ) : (
          <Badge variant={statusBadge}>{eventText}</Badge>
        )}
      </div>
      <div className="m-hide h-4 w-px bg-rule-2" />
      <div className="m-hide flex items-center gap-2 px-[14px]">
        <Label>{t('shell.venues')}</Label>
        <Badge variant={venues.error || healthyVenues < venueRows.length ? 'b-warn' : 'b-monitor'} title={venues.error?.message}>
          {repository.tape ? 'Binance' : venueRows.length ? `${healthyVenues} / ${venueRows.length}` : '—'}
        </Badge>
      </div>
      <div className="m-hide h-4 w-px bg-rule-2" />
      <div className="m-hide flex items-center gap-2 px-[14px]">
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
      <div className="m-hide flex-1" />
      <LanguageSelector />
      {/* The public ticker strip already says whether prices are moving. */}
      <div
        className={cn('flex h-full items-center gap-[7px] border-l border-rule px-4 whitespace-nowrap compact:order-first compact:border-l-0 compact:pr-0 compact:pl-3', repository.tape && 'm-hide')}
        title={`${t('common.lastCalc')} ${snapshotStamp(dataAt)}`}
      >
        <span className="block h-[5px] w-[5px] rounded-full" style={{ background: feedInk }} />
        <span className="m-hide n text-[10.5px] text-ink-2">{feedText}</span>
        <span className="n hidden text-[10.5px] text-ink-2 compact:inline" aria-hidden="true">{t(FEED_FACE[feedHealth].label)}</span>
        {/* Only a change of verdict is announced, not every latency reading. */}
        <span className="sr-only" role="status">{t('common.feed')}: {t(FEED_FACE[feedHealth].label)}</span>
      </div>
      <div className="m-hide flex h-full items-center border-l border-rule px-4">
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
    <footer className="m-hide flex h-6 shrink-0 items-center border-t border-rule-2 bg-panel-2">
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

/** The same fields at the end of the page, where a phone has room for them. */
function CompactStatus({ fields }: { fields: StatusField[] }) {
  if (!fields.length) return null
  return (
    <div className="mt-auto hidden shrink-0 flex-wrap gap-x-5 gap-y-1 border-t border-rule-2 bg-panel-2 px-3 py-2.5 compact:flex">
      {fields.map((f) => (
        <div key={f.key} className="flex items-baseline gap-1.5">
          <Label>{f.key}</Label>
          <span className="n text-[10px] text-ink-2">{f.value}</span>
        </div>
      ))}
    </div>
  )
}

/* ── app-wide notices ──────────────────────────────────────────────── */

/** Conditions that qualify every figure on the page, whichever page it is. */
function ShellNotices({ ownFeed }: { ownFeed: boolean }) {
  const { state, error, eventSnapshot, health, refreshing, reload } = useAppData()
  const watchlist = useWatchlist()
  const source = useDataSource()
  const { t, tr } = useI18n()
  const errorMessage = source === 'public'
    ? error?.message.replace(/Check system time|Insufficient aligned Binance candles/, tr)
    : error?.message
  const dataAt = eventSnapshot?.computedAt ?? health?.computedAt ?? null
  const watchlistError = watchlist.writeError ?? (watchlist.ready ? null : watchlist.readError)
  return (
    <>
      {source === 'public' && <PublicTicker />}
      {source === 'mock' ? (
        <div role="note" className="flex shrink-0 items-center gap-[11px] border-b border-[#3b2e5c] bg-[#120e1d] px-3 py-[7px] compact:flex-wrap">
          <Badge variant="b-fomo">{t('shell.demoTitle')}</Badge>
          <span className="text-[10.5px] text-ink">{t('shell.demoBody')}</span>
          <a className="ml-auto text-[11px] text-ink-hi underline underline-offset-2" href="https://github.com/Yamamoto789/altcoin-market-terminal" target="_blank" rel="noreferrer">GitHub ↗</a>
        </div>
      ) : null}
      {state === 'ERROR' && !ownFeed ? (
        <ErrorBanner
          title={t('shell.appErrorTitle')}
          detail={[
            errorMessage,
            dataAt === null ? t('shell.nothingCached') : `${t('shell.frozenAt')} ${snapshotStamp(dataAt)}`,
          ].filter(Boolean).join(' · ')}
          action={<RetryButton busy={refreshing} onClick={reload} />}
        />
      ) : null}
      {watchlistError && !ownFeed ? (
        <ErrorBanner
          title={t(watchlist.writeError ? 'shell.watchlistWriteError' : 'shell.watchlistReadError')}
          detail={watchlistError.message}
          action={<RetryButton busy={false} onClick={watchlist.reload} />}
        />
      ) : null}
    </>
  )
}

/* ── shell ─────────────────────────────────────────────────────────── */

/** Moves focus without leaving `#main` in the address of a shareable view. */
function skipToMain(event: MouseEvent) {
  event.preventDefault()
  document.getElementById('main')?.focus()
}

export function AppShell({
  module,
  topExtra,
  navFooter,
  status,
  keys,
  ownFeed = false,
  children,
}: {
  module: string
  topExtra?: ReactNode
  navFooter?: ReactNode
  status: StatusField[]
  keys: KeyHint[]
  /** The page reads its own venues, so the app's market feed failing says nothing about it. */
  ownFeed?: boolean
  children: ReactNode
}) {
  const { event, health } = useAppData()
  const { locale, t } = useI18n()
  useEffect(() => {
    document.title = `${module} · Altcoin Market Terminal`
  }, [module])
  return (
    <div className="shell flex h-full min-h-0 flex-col overflow-hidden bg-bg" data-locale={locale}>
      <a className="btn pri sr-only focus:not-sr-only focus:absolute focus:top-1.5 focus:left-2 focus:z-50 focus:px-[11px]" href="#main" onClick={skipToMain}>
        {t('shell.skipToMain')}
      </a>
      <TopBar module={module} extra={topExtra} />
      <ShellNotices ownFeed={ownFeed} />
      <div className="flex min-h-0 flex-1 compact:flex-col">
        <NavRail universeSize={event?.universeSize ?? health?.universe.discovered} footer={navFooter} />
        <main id="main" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-bg">
          {children}
          <CompactStatus fields={status} />
        </main>
      </div>
      <StatusBar fields={status} keys={keys} />
    </div>
  )
}
