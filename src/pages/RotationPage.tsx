/**
 * Rotation — the primary screen.
 *
 * Workflow this file exists to protect:
 *   scan table → select symbol → inspect in split view → move to next.
 * No modal. Selecting a row never navigates, never refetches the table, and
 * never moves the table's scroll position.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import {
  Badge,
  Chip,
  ErrorBanner,
  Label,
  MetricGroup,
  MiniBar,
  Panel,
  SelectFace,
  SkeletonRow,
  StaleRibbon,
} from '@/components/primitives'
import { Icon } from '@/components/primitives/Icon'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { RS_COLORS, RelativeStrengthChart } from '@/components/charts/Statistical'
import { useActiveEvent, usePollingSnapshot, useRotation, useSymbolDetail, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useAppData } from '@/data/app-state'
import { useI18n } from '@/i18n'
import { metricGroups } from '@/design/metricGroups'
import {
  INK,
  SECTORS,
  crashClass,
  emaClass,
  emaDefinition,
  emaShort,
  recoveryClass,
  recoveryColor,
  recoveryLabel,
  t80Color,
  takerColor,
  tone,
  volumeTone,
} from '@/design/state'
import {
  DASH,
  hours,
  pct,
  percentile,
  price as fmtPrice,
  signedPct,
  sigma,
  takerPct,
  utcTime,
} from '@/design/format'
import type {
  QuickFilter,
  RecoveryAsset,
  RotationQuery,
  Sector,
  SortKey,
} from '@contracts/types'
import type { MarketStructureState } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

/* ── column contract ───────────────────────────────────────────────── */

interface Column {
  key: SortKey
  label: string
  width: number
  align: 'l' | 'r'
  definition: string
}

const COLUMNS: Column[] = [
  { key: 'rotationRank', label: '#', width: 38, align: 'l', definition: 'Rotation rank within the event universe. Ordering only — it is not a quality score, and the detailed axes are always visible alongside it.' },
  { key: 'symbol', label: 'Symbol', width: 104, align: 'l', definition: 'Binance USDT-M perpetual.' },
  { key: 'lastPrice', label: 'Price', width: 82, align: 'r', definition: 'Last mark price. Decimals scale with magnitude.' },
  { key: 'change24hPct', label: '24H', width: 62, align: 'r', definition: 'Rolling 24-hour change.' },
  { key: 'drawdownPct', label: 'Drawdown', width: 66, align: 'r', definition: 'FOMO high to structural low. The wick low is tracked separately and never anchors this figure.' },
  { key: 'recoveryPct', label: 'Recovery', width: 66, align: 'r', definition: 'Retrace of the crash range. Structural low = 0%, FOMO high = 100%.' },
  { key: 'recoveryPercentile', label: 'Rec %ile', width: 58, align: 'r', definition: 'Rank of this recovery across the computed universe, 0–100.' },
  { key: 't80Hours', label: 'T80', width: 52, align: 'r', definition: 'Hours from the structural low to 80% recovery. An em-dash means the level was never reached.' },
  { key: 'deleveragingAlphaPct', label: 'Alpha', width: 60, align: 'r', definition: 'Deleveraging alpha: recovery versus the universe median path. Provisional excess-recovery measure, not yet beta-adjusted.' },
  { key: 'alphaZ', label: 'Alpha Z', width: 56, align: 'r', definition: 'Cross-sectional z-score of deleveraging alpha.' },
  { key: 'vsSectorPct', label: 'Sector RS', width: 60, align: 'r', definition: 'Relative strength versus the sector median since the crash low.' },
  { key: 'volumeZ', label: 'Vol Z', width: 50, align: 'r', definition: 'Volume z-score against the 30-day baseline for the same interval.' },
  { key: 'takerBuyRatio', label: 'Taker Buy', width: 82, align: 'r', definition: 'Cumulative taker buy ratio since the structural low. Centred on 50%, not zero.' },
]

/** Non-sortable state columns. */
const STATE_COLUMNS = [
  { key: 'crash', label: 'Crash', width: 76 },
  { key: 'recovery', label: 'Recovery', width: 94 },
  { key: 'ema', label: 'EMA State', width: 126 },
] as const

const STRUCTURE_BADGE: Record<MarketStructureState, string> = {
  RISK_REBUILD: 'ms-risk', SHORT_COVERING: 'ms-short', LEVERAGED_CHASE: 'ms-chase',
  FAILED_RECOVERY: 'ms-failed', NEUTRAL: 'ms-neutral', INCOMPLETE: 'ms-incomplete',
}
const ROTATION_DROP = new Set<SortKey>(['vsSectorPct', 'volumeZ', 'recoveryPercentile', 'alphaZ'])

const ZH_ROTATION_LABELS: Record<string, string> = {
  Symbol: '標的', Price: '價格', Drawdown: '跌幅', Recovery: '恢復幅度',
  'Rec %ile': '恢復百分位', Alpha: 'Alpha', 'Alpha Z': 'Alpha Z',
  'Sector RS': '板塊 RS', 'Vol Z': '成交量 Z', 'Taker Buy': '主動買入',
  Crash: '下跌', 'EMA State': 'EMA 狀態', Leaders: '領先標的',
  'Strong Recovery': '強勢恢復', 'EMA200 Reclaim': 'EMA200 站回',
  'EMA200 Rejected': 'EMA200 受阻回落', 'New High': '創新高',
  'Extreme Crash': '極端下跌', 'High Alpha': '高 Alpha', 'Losing Bid': '買盤轉弱',
}

function rotationLabel(label: string, locale: 'en' | 'zh-TW') {
  return locale === 'zh-TW' ? ZH_ROTATION_LABELS[label] ?? label : label
}

const QUICK_FILTERS: { key: QuickFilter; label: string }[] = [
  { key: 'LEADERS', label: 'Leaders' },
  { key: 'STRONG_RECOVERY', label: 'Strong Recovery' },
  { key: 'EMA200_RECLAIM', label: 'EMA200 Reclaim' },
  { key: 'EMA200_REJECTED', label: 'EMA200 Rejected' },
  { key: 'NEW_HIGH', label: 'New High' },
  { key: 'EXTREME_CRASH', label: 'Extreme Crash' },
  { key: 'HIGH_ALPHA', label: 'High Alpha' },
  { key: 'LOSING_BID', label: 'Losing Bid' },
]

const MIN_LIQUIDITY = 60e6

/**
 * Chip counts come from the repository's own predicates — one query per
 * filter rather than a second copy of the rules in the UI. A live backend
 * should serve these as one aggregate; see BACKEND HANDOFF.
 */
function useQuickFilterCounts(eventId: string | undefined, sector: Sector | 'All') {
  const repo = useRepository()
  const [counts, setCounts] = useState<Partial<Record<QuickFilter, number>>>({})
  useEffect(() => {
    if (!eventId) return
    let live = true
    Promise.all(
      QUICK_FILTERS.map((q) =>
        repo
          .queryRotation({
            eventId,
            sector,
            quickFilter: q.key,
            minLiquidityUsd: MIN_LIQUIDITY,
          })
          .then((s) => [q.key, s.data.matched] as const)
          .catch(() => [q.key, 0] as const),
      ),
    ).then((pairs) => {
      if (live) setCounts(Object.fromEntries(pairs) as Partial<Record<QuickFilter, number>>)
    })
    return () => {
      live = false
    }
  }, [repo, eventId, sector])
  return counts
}

/* ── inspector ─────────────────────────────────────────────────────── */

function RecoveryPathBar({ asset }: { asset: RecoveryAsset }) {
  const { recovery, crash } = asset
  const width = 376
  const SCALE = 115
  const levels = [
    { level: 25, t: recovery.t25Hours },
    { level: 50, t: recovery.t50Hours },
    { level: 80, t: recovery.t80Hours },
    { level: 100, t: recovery.t100Hours },
  ]
  const ink = recoveryColor(recovery.recoveryPct)
  return (
    <div className="border-b border-rule px-3 py-[11px]">
      <div className="mb-[9px] flex items-center justify-between">
        <Label>Recovery Path</Label>
        <span className="n text-[10px]" style={{ color: ink }}>
          {pct(recovery.recoveryPct)} of crash range
        </span>
      </div>
      <svg width={width} height={52} className="block">
        <rect x={0} y={16} width={width} height={9} fill={INK.grid} />
        <rect
          x={0}
          y={16}
          width={(Math.min(recovery.recoveryPct, SCALE) / SCALE) * width}
          height={9}
          fill={ink}
        />
        {levels.map((l) => {
          const x = (l.level / SCALE) * width
          const reached = recovery.recoveryPct >= l.level
          return (
            <g key={l.level}>
              <line x1={x} y1={10} x2={x} y2={31} stroke={reached ? INK.hi : '#39424E'} />
              <text
                x={x}
                y={7}
                textAnchor="middle"
                fill={reached ? INK.hi : '#39424E'}
                fontSize={8.5}
                fontFamily="IBM Plex Mono, monospace"
              >
                {l.level}%
              </text>
              <text
                x={x}
                y={42}
                textAnchor="middle"
                fill={reached ? INK.dim : INK.off}
                fontSize={9}
                fontFamily="IBM Plex Mono, monospace"
              >
                {hours(l.t)}
              </text>
            </g>
          )
        })}
        <text x={0} y={52} fill={INK.faint} fontSize={8.5} fontFamily="IBM Plex Mono, monospace">
          CRASH LOW {fmtPrice(crash.structuralLow)}
        </text>
        <text
          x={width}
          y={52}
          textAnchor="end"
          fill={INK.faint}
          fontSize={8.5}
          fontFamily="IBM Plex Mono, monospace"
        >
          FOMO HIGH {fmtPrice(crash.fomoHigh)}
        </text>
      </svg>
    </div>
  )
}

function Inspector({
  asset,
  eventId,
  watched,
  onToggleWatch,
  onOpen,
}: {
  asset: RecoveryAsset
  eventId: string | undefined
  watched: boolean
  onToggleWatch: () => void
  onOpen: () => void
}) {
  const { tr, locale } = useI18n()
  const groups = useMemo(() => metricGroups(asset, true), [asset])
  // Doubles as a prefetch: Enter then opens the detail page from cache.
  const { data: detail, loading: detailLoading } = useSymbolDetail(eventId, asset.symbol)
  const ink = recoveryColor(asset.recovery.recoveryPct)

  return (
    <Panel
      title="Symbol Inspector"
      className="absolute inset-y-0 right-0 z-10 w-[396px] overflow-hidden border-l border-rule-2 shadow-[-14px_0_24px_rgba(0,0,0,0.48)]"
      right={
        <div className="flex items-center gap-2">
          <span className="n text-[9px] text-ink-3">J / K</span>
          <span className="n text-[9px] text-ink-3">↵ {locale === 'zh-TW' ? '完整詳情' : 'full detail'}</span>
        </div>
      }
    >
      <div className="border-b border-rule px-3 pt-3 pb-[10px]">
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-baseline gap-2">
              <span className="n text-[19px] font-semibold tracking-[0.01em] text-ink-hi">
                {asset.symbol}
              </span>
              <span className="n text-[10px] text-ink-3">{tr(asset.sector)} · PERP</span>
            </div>
            <div className="mt-[7px] flex items-baseline gap-[9px]">
              <span className="n text-[16px] text-ink-hi">{fmtPrice(asset.lastPrice)}</span>
              <span className={`n text-[12px] ${tone(asset.change24hPct)}`}>
                {signedPct(asset.change24hPct)}
              </span>
              <span className="n text-[10px] text-ink-3">24h</span>
            </div>
          </div>
          <div className="flex flex-col items-end gap-[5px]">
            <Badge
              variant={emaClass(asset.trend.state)}
              style={{ fontSize: 10, padding: '4px 6px' }}
              title={tr(emaDefinition(asset.trend.state))}
            >
              {tr(emaShort(asset.trend.state))}
            </Badge>
            <span className="n text-[9.5px] text-ink-3">{locale === 'zh-TW' ? '輪動' : 'Rotation'} #{asset.rotationRank}</span>
            <span className="n text-[9.5px] text-ink-3">
              {locale === 'zh-TW' ? '板塊' : 'Sector'} #{asset.relative.sectorRank} / {asset.relative.sectorSize}
            </span>
          </div>
        </div>
      </div>

      <RecoveryPathBar asset={asset} />

      <div className="min-h-0 flex-1 overflow-auto">
        {groups.map((g) => (
          <MetricGroup key={g.title} title={g.title} accent={g.accent} note={g.note} rows={g.rows} />
        ))}

        <div className="mg">
          <div className="flex items-center gap-[7px] bg-[#0E1217] px-3 pt-2 pb-[6px]">
            <span className="block h-[9px] w-[2px]" style={{ background: INK.blue }} />
            <Label style={{ color: INK.blue }}>
              Relative Strength · from crash low = 100
            </Label>
          </div>
          <div className="px-3 pt-2 pb-[10px]">
            {detail ? (
              <>
                <RelativeStrengthChart
                  series={detail.relativeStrength}
                  symbolColor={ink}
                  height={96}
                  showAxis={false}
                />
                <div className="mt-[7px] flex flex-wrap gap-3">
                  {[
                    { k: asset.base, c: ink, v: detail.relativeStrength.symbol.at(-1) },
                    { k: 'BTC', c: RS_COLORS.btc, v: detail.relativeStrength.btc.at(-1) },
                    { k: 'ETH', c: RS_COLORS.eth, v: detail.relativeStrength.eth.at(-1) },
                    {
                      k: 'Sector',
                      c: RS_COLORS.sector,
                      v: detail.relativeStrength.sectorMedian.at(-1),
                    },
                  ].map((l) => (
                    <div key={l.k} className="flex items-center gap-[5px]">
                      <span className="block h-[2px] w-[10px]" style={{ background: l.c }} />
                      <span className="n text-[9px] text-ink-2">{l.k}</span>
                      <span className="n text-[9px]" style={{ color: l.c }}>
                        {l.v?.toFixed(1) ?? DASH}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex h-[96px] items-center justify-center">
                <span className="n text-[9.5px] text-ink-3">
                  {detailLoading ? 'loading series…' : 'series unavailable'}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 gap-[7px] border-t border-rule-2 p-3">
        <button type="button" className="btn pri flex-1" onClick={onOpen}>
          Open Symbol Detail
        </button>
        <button type="button" className="btn w-24" onClick={onToggleWatch}>
          {watched ? '✓ Watching' : '+ Watchlist'}
        </button>
      </div>
    </Panel>
  )
}

/* ── page ──────────────────────────────────────────────────────────── */

function RotationNonActiveState() {
  const app = useAppData()
  const { t, tr, locale } = useI18n()
  const health = app.health
  const candidate = signedPct(health?.noEventCandidate?.medianDrawdownPct, 2)
  const at = health?.noEventCandidate?.at ?? app.lastPolledAt
  const next = at ? Math.ceil(at / 900_000) * 900_000 : null
  if (app.state === 'ERROR') {
    return <div className="flex flex-1 flex-col"><ErrorBanner title={t('overview.errorTitle')} detail={app.error?.message} action={<button type="button" className="btn" onClick={app.reload}>{t('common.retry')}</button>} /><div className="flex flex-1 items-center justify-center"><span className="inact">{t('overview.errorBody')}</span></div></div>
  }
  if (app.state === 'INITIALIZING') {
    return <div className="flex flex-1 items-center justify-center"><Badge variant="b-load">{t('shell.initializing')}</Badge></div>
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel">
      <div className="shrink-0 border-b border-rule-2 bg-panel-2">
        <div className="flex items-center gap-[10px] border-b border-rule px-[14px] py-[9px]"><div className="relative flex items-center"><Icon name="search" size={11} color={INK.faint} /><div className="ml-2 flex h-[26px] w-[190px] items-center border border-rule-2 px-2"><span className="n text-[11px] text-[#3A424D]">{t('rotation.searchSymbol')}</span></div></div><div className="h-[18px] w-px bg-rule-2" /><Label>{t('common.sector')}</Label>{SECTORS.map((sector) => <span className="f" key={sector}>{tr(sector)}</span>)}<div className="flex-1" /><Badge variant="b-none">{t('rotation.filtersUnavailable')}</Badge></div>
        <div className="flex items-center gap-2 px-[14px] py-2"><Label>{t('rotation.quick')}</Label><span className="dash">—</span><div className="flex-1" /><Label>{t('rotation.sort')}</Label><span className="dash">—</span></div>
      </div>
      <div className="flex h-[27px] shrink-0 bg-panel-2">{COLUMNS.map((column) => <div key={column.key} className="lbl flex items-center border-r border-rule px-2" style={{ width: column.width }}>{rotationLabel(column.label, locale)}</div>)}{STATE_COLUMNS.map((column) => <div key={column.key} className="lbl flex items-center border-r border-rule px-2" style={{ width: column.width }}>{rotationLabel(column.label, locale)}</div>)}</div>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-10">
        <Icon name="search" size={34} color="#2F3946" width={1.3} />
        <div className="text-center"><div className="text-[13px] font-semibold tracking-[.05em] text-ink-hi">{t('rotation.noActiveTitle')}</div><div className="mt-2.5 max-w-[520px] text-[11px] leading-[1.65] text-ink-3">{t('rotation.noActiveBody')}</div></div>
        <div className="mt-1.5 flex border border-rule-2 bg-panel">
          {[
            [t('rotation.liveMonitoring'), t('shell.active'), INK.up],
            [t('common.universe'), String(health?.universe.discovered ?? 0), INK.hi],
            [t('rotation.latestCandidateDd'), candidate, INK.base],
            [t('rotation.nextEvaluation'), next ? `${utcTime(next)} UTC` : DASH, INK.base],
          ].map(([label, value, color]) => <div key={label} className="flex flex-col gap-2 border-r border-rule px-[18px] py-[11px] last:border-r-0"><Label>{label}</Label><span className="n text-[12px]" style={{ color }}>{value}</span></div>)}
        </div>
        <div className="inact">{t('rotation.triggerNote')}</div>
      </div>
      <div className="flex h-[34px] shrink-0 items-center border-t border-rule-2 bg-panel-2"><Label className="px-[14px]">{t('rotation.rows')}</Label><span className="dash">—</span></div>
    </div>
  )
}

export default function RotationPage() {
  const navigate = useNavigate()
  const app = useAppData()
  const { t, tr, locale } = useI18n()
  const [params, setParams] = useSearchParams()
  const { data: activeEvent } = useActiveEvent()
  const repo = useRepository()
  const requestedEventId = params.get('event')
  const archive = usePollingSnapshot(repo.listEventArchive ? () => repo.listEventArchive!(100) : undefined, 'rotation-events', 60_000, Boolean(requestedEventId))
  const event = requestedEventId ? archive.data?.find((item) => item.id === requestedEventId) ?? null : activeEvent
  const { symbols: watchlist, toggle: toggleWatch } = useWatchlist()
  const structure = usePollingSnapshot(repo.getMarketStructure ? () => repo.getMarketStructure!() : undefined, 'rotation-structure', 30_000, Boolean(event))
  const structureBySymbol = useMemo(() => new Map((structure.data?.rows ?? []).map((row) => [row.symbol, row])), [structure.data])

  const sector = (params.get('sector') as Sector | 'All') ?? 'All'
  const quick = (params.get('quick') as QuickFilter | null) ?? undefined
  const sortKey = (params.get('sort') as SortKey) ?? 'rotationRank'
  const sortDir = (params.get('dir') as 'asc' | 'desc') ?? 'asc'
  const search = params.get('q') ?? ''
  const selected = params.get('symbol')

  const patch = useCallback(
    (next: Record<string, string | null>) => {
      setParams(
        (prev) => {
          const p = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(next)) {
            if (v === null || v === '') p.delete(k)
            else p.set(k, v)
          }
          return p
        },
        { replace: true },
      )
    },
    [setParams],
  )

  const query: RotationQuery | null = event
    ? {
        eventId: event.id,
        sector,
        quickFilter: quick,
        search: search || undefined,
        minLiquidityUsd: MIN_LIQUIDITY,
        sortKey,
        sortDir,
      }
    : null

  const { data, snapshot, loading, error } = useRotation(query)
  const counts = useQuickFilterCounts(event?.id, sector)
  const rows = useMemo(() => data?.rows ?? [], [data])

  /* ── selection + keyboard cursor ─────────────────────────────── */

  const selectedAsset = useMemo(
    () => rows.find((r) => r.symbol === selected) ?? rows[0] ?? null,
    [rows, selected],
  )
  const cursorIndex = useMemo(
    () => Math.max(0, rows.findIndex((r) => r.symbol === selectedAsset?.symbol)),
    [rows, selectedAsset],
  )

  const scrollRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map())
  const searchRef = useRef<HTMLInputElement>(null)
  // Only a keyboard move scrolls; a mouse click must never move the table.
  const keyboardMove = useRef(false)

  const select = useCallback(
    (symbol: string, viaKeyboard = false) => {
      keyboardMove.current = viaKeyboard
      patch({ symbol })
    },
    [patch],
  )

  useEffect(() => {
    if (!keyboardMove.current || !selectedAsset) return
    keyboardMove.current = false
    rowRefs.current.get(selectedAsset.symbol)?.scrollIntoView({ block: 'nearest' })
  }, [selectedAsset])

  const move = useCallback(
    (delta: number) => {
      if (!rows.length) return
      const next = Math.min(rows.length - 1, Math.max(0, cursorIndex + delta))
      select(rows[next].symbol, true)
    },
    [rows, cursorIndex, select],
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable === true

      if (e.key === '/' && !typing) {
        e.preventDefault()
        searchRef.current?.focus()
        searchRef.current?.select()
        return
      }
      if (e.key === 'Escape') {
        if (typing) {
          ;(target as HTMLInputElement).blur()
          return
        }
        if (search) patch({ q: null })
        return
      }
      if (typing) return

      switch (e.key) {
        case 'j':
        case 'J':
        case 'ArrowDown':
          e.preventDefault()
          move(1)
          break
        case 'k':
        case 'K':
        case 'ArrowUp':
          e.preventDefault()
          move(-1)
          break
        case 'Enter':
          if (selectedAsset) {
            e.preventDefault()
            navigate(`/symbol/${selectedAsset.symbol}?from=rotation`)
          }
          break
        case 'w':
        case 'W':
          if (selectedAsset) {
            e.preventDefault()
            toggleWatch(selectedAsset.symbol)
          }
          break
        case 'm':
        case 'M':
          navigate('/map')
          break
        default:
          break
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [move, navigate, selectedAsset, toggleWatch, search, patch])

  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      patch({ dir: sortDir === 'asc' ? 'desc' : 'asc' })
    } else {
      // Rank and symbol read ascending; every metric reads best-first.
      patch({ sort: key, dir: key === 'rotationRank' || key === 'symbol' ? 'asc' : 'desc' })
    }
  }

  const sortLabel = rotationLabel(COLUMNS.find((c) => c.key === sortKey)?.label ?? 'Rank', locale)

  return (
    <AppShell
      module={t('shell.rotation')}
      watchCount={watchlist.length}
      navFooter={
        <div className="border-t border-rule px-3 py-[10px]">
          <Label className="mb-2 block">{t('rotation.savedScreens')}</Label>
          {[
            { k: t('rotation.ema200Reclaims'), n: counts.EMA200_RECLAIM },
            { k: t('rotation.extremeCrash'), n: counts.EXTREME_CRASH },
            { k: t('rotation.highAlpha'), n: counts.HIGH_ALPHA },
          ].map((s) => (
            <div key={s.k} className="flex items-center justify-between py-1">
              <span className="font-sans text-[10.5px] leading-none text-ink-2">{s.k}</span>
              <span className="n text-[9.5px] text-ink-3">{s.n ?? DASH}</span>
            </div>
          ))}
        </div>
      }
      status={[
        { key: t('shell.event'), value: event?.id ?? t('shell.none') },
        { key: t('common.interval'), value: event?.interval ?? '15m' },
        { key: t('rotation.rows'), value: event ? `${data?.matched ?? 0} / ${data?.universeSize ?? 0}` : DASH },
        { key: event ? t('common.lastCalc') : t('common.lastPoll'), value: snapshot ? `${utcTime(snapshot.computedAt)}:00 UTC` : app.lastPolledAt ? `${utcTime(app.lastPolledAt)} UTC` : DASH },
      ]}
      keys={[
        { key: 'J K', action: locale === 'zh-TW' ? '移動' : 'Move' },
        { key: '↵', action: locale === 'zh-TW' ? '詳情' : 'Detail' },
        { key: 'W', action: locale === 'zh-TW' ? '觀察' : 'Watch' },
        { key: '/', action: t('common.search') },
      ]}
    >
      {!event ? <RotationNonActiveState /> : <>
      {/* ── filter bar ───────────────────────────────────────────── */}
      <div className="shrink-0 border-b border-rule-2 bg-panel-2">
        <div className="flex items-center gap-[10px] border-b border-rule px-[14px] py-[9px]">
          <div className="relative flex items-center">
            <span className="pointer-events-none absolute left-2">
              <Icon name="search" size={11} color={INK.faint} />
            </span>
            <input
              ref={searchRef}
              className="q"
              type="text"
              placeholder={t('rotation.searchSymbol')}
              value={search}
              onChange={(e) => patch({ q: e.target.value.toUpperCase() || null })}
            />
          </div>
          <div className="h-[18px] w-px bg-rule-2" />
          <Label>{t('common.sector')}</Label>
          <div className="flex gap-1">
            {SECTORS.map((s) => (
              <Chip
                key={s}
                active={sector === s}
                onClick={() => patch({ sector: s === 'All' ? null : s })}
              >
                {tr(s)}
              </Chip>
            ))}
          </div>
          <div className="flex-1" />
          <SelectFace label={t('rotation.liquidity')} value="≥ $60M" />
          <SelectFace label={t('rotation.crash')} value={locale === 'zh-TW' ? '全部' : 'All'} />
          <SelectFace label={t('rotation.recovery')} value={locale === 'zh-TW' ? '全部' : 'All'} />
          <SelectFace label="EMA" value="All" />
          <SelectFace label={t('rotation.columns')} dashed icon={<Icon name="columns" size={10} color={INK.dim} />} />
        </div>
        <div className="flex items-center gap-2 px-[14px] py-2">
          <Label>{t('rotation.quick')}</Label>
          <div className="flex gap-1">
            {QUICK_FILTERS.map((q) => (
              <Chip
                key={q.key}
                quiet
                active={quick === q.key}
                count={counts[q.key] ?? DASH}
                onClick={() => patch({ quick: quick === q.key ? null : q.key })}
              >
                {rotationLabel(q.label, locale)}
              </Chip>
            ))}
          </div>
          <div className="flex-1" />
          <span className="n text-[10.5px] text-ink-2">
            {data ? (locale === 'zh-TW' ? `${data.matched} / ${data.universeSize} 筆標的符合` : `${data.matched} of ${data.universeSize} symbols match`) : DASH}
          </span>
          <div className="h-4 w-px bg-rule-2" />
          <span className="n text-[10.5px] text-ink-3">{locale === 'zh-TW' ? '排序依據' : 'sorted by'}</span>
          <span className="n text-[10.5px]" style={{ color: INK.amber }}>
            {sortLabel} {sortDir}
          </span>
        </div>
      </div>

      {error && !data ? (
        <ErrorBanner title={locale === 'zh-TW' ? '輪動查詢失敗' : 'Rotation query failed'} detail={error.message} />
      ) : null}
      {snapshot?.stale ? <StaleRibbon since={`${utcTime(snapshot.computedAt)} UTC`} /> : null}

      {/* ── split view ───────────────────────────────────────────── */}
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
            <table className="rt rotation-table w-full">
              <thead>
                <tr>
                  {COLUMNS.map((c) => (
                    <th
                      key={c.key}
                      className={`${c.align === 'l' ? 'l' : ''} ${sortKey === c.key ? 'act' : ''} ${ROTATION_DROP.has(c.key) ? 'drop-1280' : ''}`}
                      style={{ width: c.width }}
                      onClick={() => onSort(c.key)}
                    >
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span>
                            {rotationLabel(c.label, locale)}
                            {sortKey === c.key ? (sortDir === 'asc' ? ' ▴' : ' ▾') : ''}
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>{c.definition}</TooltipContent>
                      </Tooltip>
                    </th>
                  ))}
                  {STATE_COLUMNS.map((c) => (
                    <th key={c.key} style={{ width: c.width, cursor: 'default' }}>
                      {rotationLabel(c.label, locale)}
                    </th>
                  ))}
                  <th className="l fence" style={{ width: 130, cursor: 'default' }}>{locale === 'zh-TW' ? '市場結構' : 'Market Structure'}</th>
                </tr>
              </thead>
              <tbody>
                {loading
                  ? Array.from({ length: 16 }, (_, i) => (
                      <tr key={i}>
                        <td colSpan={COLUMNS.length + STATE_COLUMNS.length + 1} className="!p-0">
                          <SkeletonRow widths={[24, 58, 70, 44, 52, 44, 60]} alt={i % 2 === 1} />
                        </td>
                      </tr>
                    ))
                  : rows.map((a) => {
                      const isSel = a.symbol === selectedAsset?.symbol
                      return (
                        <tr
                          key={a.symbol}
                          ref={(el) => {
                            if (el) rowRefs.current.set(a.symbol, el)
                            else rowRefs.current.delete(a.symbol)
                          }}
                          className={isSel ? 'sel cursor' : ''}
                          onClick={() => select(a.symbol)}
                          onDoubleClick={() => navigate(`/symbol/${a.symbol}?from=rotation`)}
                        >
                          <td className="l" style={{ color: INK.faint, fontSize: 10 }}>
                            {a.rotationRank}
                          </td>
                          <td className="l">
                            <div className="flex items-baseline gap-[5px]">
                              <span className="text-[11.5px] font-medium text-ink-hi">{a.base}</span>
                              <span
                                className="text-[8.5px] tracking-[0.05em]"
                                style={{ color: INK.off }}
                              >
                                {tr(a.sector)}
                              </span>
                            </div>
                          </td>
                          <td style={{ color: INK.hi }}>{fmtPrice(a.lastPrice)}</td>
                          <td className={tone(a.change24hPct)}>{signedPct(a.change24hPct)}</td>
                          <td className="dn">{signedPct(a.crash.drawdownPct)}</td>
                          <td
                            style={{
                              color: recoveryColor(a.recovery.recoveryPct),
                              fontWeight: 500,
                            }}
                          >
                            {pct(a.recovery.recoveryPct)}
                          </td>
                          <td className="drop-1280" style={{ color: INK.dim }}>
                            {percentile(a.recovery.recoveryPercentile)}
                          </td>
                          <td style={{ color: t80Color(a.recovery.t80Hours) }}>
                            {hours(a.recovery.t80Hours)}
                          </td>
                          <td
                            className={tone(a.relative.deleveragingAlphaPct)}
                            style={{ fontWeight: 500 }}
                          >
                            {signedPct(a.relative.deleveragingAlphaPct)}
                          </td>
                          <td className={`${tone(a.relative.alphaZ)} drop-1280`} style={{ opacity: 0.8 }}>
                            {sigma(a.relative.alphaZ).replace('σ', '')}
                          </td>
                          <td className={`${tone(a.relative.vsSectorPct)} drop-1280`}>
                            {signedPct(a.relative.vsSectorPct)}
                          </td>
                          <td className={`${volumeTone(a.flow.volumeZ)} drop-1280`}>
                            {sigma(a.flow.volumeZ).replace('σ', '')}
                          </td>
                          <td>
                            <div className="flex items-center justify-end gap-[6px]">
                              <MiniBar
                                width={34}
                                height={7}
                                value={a.flow.takerBuyRatio * 100}
                                color={takerColor(a.flow.takerBuyRatio)}
                                midpoint
                              />
                              <span style={{ color: takerColor(a.flow.takerBuyRatio) }}>
                                {takerPct(a.flow.takerBuyRatio)}
                              </span>
                            </div>
                          </td>
                          <td>
                            <Badge variant={crashClass(a.crash.severity)}>
                              {a.crash.severity}
                            </Badge>
                          </td>
                          <td>
                            <Badge variant={recoveryClass(a.recovery.state)}>
                              {recoveryLabel(a.recovery.state)}
                            </Badge>
                          </td>
                          <td>
                            <Badge
                              variant={emaClass(a.trend.state)}
                              title={tr(emaDefinition(a.trend.state))}
                            >
                              {tr(emaShort(a.trend.state))}
                            </Badge>
                          </td>
                          <td className="l fence">{structureBySymbol.get(a.symbol) ? <Badge variant={STRUCTURE_BADGE[structureBySymbol.get(a.symbol)!.state]}>{enumLabel(structureBySymbol.get(a.symbol)!.state, locale)}</Badge> : <Badge variant="ms-incomplete">{enumLabel('INCOMPLETE', locale)}</Badge>}</td>
                        </tr>
                      )
                    })}
              </tbody>
            </table>
            {!loading && rows.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-[14px] px-10 py-16">
                <Icon name="search" size={34} color="#2F3946" width={1.3} />
                <div className="text-center">
                  <div className="font-sans text-[13px] leading-none font-medium text-ink-hi">
                    No symbols match the current filters
                  </div>
                  <div className="mt-2 max-w-[460px] font-sans text-[11px] leading-[1.6] text-ink-3">
                    {quick ? (
                      <>
                        <span className="n text-ink-2">{
                          QUICK_FILTERS.find((q) => q.key === quick)?.label
                        }</span>{' '}
                        returns nothing inside sector{' '}
                        <span className="n text-ink-2">{sector}</span> for this event.
                      </>
                    ) : (
                      <>
                        Nothing in the universe matches{' '}
                        <span className="n text-ink-2">{search || sector}</span> at the current
                        liquidity floor.
                      </>
                    )}
                  </div>
                </div>
                <div className="flex gap-2">
                  {quick ? (
                    <button
                      type="button"
                      className="btn pri"
                      onClick={() => patch({ quick: null })}
                    >
                      Drop “{QUICK_FILTERS.find((q) => q.key === quick)?.label}” →{' '}
                      {counts[quick] !== undefined ? '' : ''}
                      {data?.universeSize ?? 0} symbols
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn"
                    onClick={() => patch({ quick: null, sector: null, q: null })}
                  >
                    Clear all filters
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* aggregates over the FILTERED set */}
          <div className="flex h-[30px] shrink-0 items-center border-t border-rule-2 bg-panel-2">
            {[
              { k: 'Matched', v: data ? String(data.matched) : DASH },
              { k: 'Median recovery', v: data ? pct(data.summary.medianRecoveryPct, 1) : DASH },
              { k: 'Median alpha', v: data ? signedPct(data.summary.medianAlphaPct) : DASH },
              {
                k: '> EMA200',
                v: data ? `${data.summary.aboveEma200Count} / ${data.matched}` : DASH,
              },
              { k: 'New highs', v: data ? String(data.summary.newHighCount) : DASH },
              {
                k: 'Universe median',
                v: event ? pct(event.medianRecoveryPct, 1) : DASH,
              },
            ].map((f) => (
              <div
                key={f.k}
                className="flex h-full items-center gap-[7px] border-r border-rule px-[14px]"
              >
                <Label>{f.k}</Label>
                <span className="n text-[11px] text-ink-hi">{f.v}</span>
              </div>
            ))}
          </div>
        </div>

        {selectedAsset ? (
          <Inspector
            asset={selectedAsset}
            eventId={event?.id}
            watched={watchlist.includes(selectedAsset.symbol)}
            onToggleWatch={() => toggleWatch(selectedAsset.symbol)}
            onOpen={() => navigate(`/symbol/${selectedAsset.symbol}?from=rotation`)}
          />
        ) : (
          <Panel title="Symbol Inspector" className="absolute inset-y-0 right-0 z-10 w-[396px] border-l border-rule-2 shadow-[-14px_0_24px_rgba(0,0,0,0.48)]">
            <div className="flex flex-1 items-center justify-center">
              <span className="n text-[10.5px] text-ink-3">{locale === 'zh-TW' ? '選擇一列以檢視' : 'Select a row to inspect'}</span>
            </div>
          </Panel>
        )}
      </div>
      </>}
    </AppShell>
  )
}
