import { translateLiteral as rotationLabel } from '@/i18n/literals'
import { zhText } from '@/i18n/labels'
/**
 * Rotation — the primary screen.
 *
 * Workflow this file exists to protect:
 *   scan table → select symbol → inspect in split view → move to next.
 * No modal. Selecting a row never navigates, never refetches the table, and
 * never moves the table's scroll position.
 */

import { useCallback, useEffect, useMemo, useRef } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import {
  Badge,
  Chip,
  Label,
  MetricGroup,
  MiniBar,
  Panel,
  SkeletonRow,
} from '@/components/primitives'
import { Icon } from '@/components/primitives/Icon'
import { EventScopeFallback, HistoricalEventRibbon } from '@/components/EventScopeNotice'
import { SnapshotNotice } from '@/components/SnapshotNotice'
import { FilterMenu } from '@/components/ui/filter-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { RS_COLORS, RelativeStrengthChart } from '@/components/charts/Statistical'
import { useEventScope, useEventStructure, usePollingSnapshot, useQuickFilterCounts, useRotation, useSymbolDetail } from '@/data/hooks'
import { useNow, useRepository } from '@/data/repository'
import { useAppData, useEventVerdict } from '@/data/app-state'
import { nextBarClose } from '@/data/freshness'
import { useWatchlist } from '@/data/watchlist'
import {
  CRASH_VALUES,
  DEFAULT_LIQUIDITY,
  EMA_VALUES,
  LIQUIDITY_VALUES,
  RECOVERY_VALUES,
  parseRotationFilters,
  rotationBaseQuery,
  rotationQuery,
  toggleValue,
} from '@/data/rotation-query'
import { useHotkeys } from '@/lib/hotkeys'
import { symbolPath } from '@/lib/navigation'
import { useI18n } from '@/i18n'
import { metricGroups } from '@/design/metricGroups'
import {
  INK,
  SECTORS,
  STRUCTURE_BADGE,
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
  snapshotStamp,
  takerPct,
  utcTime,
} from '@/design/format'
import type { QuickFilter, RecoveryAsset, SortKey } from '@contracts/types'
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
  { key: 'lastPrice', label: 'Price', width: 82, align: 'r', definition: 'Close of the last completed 15m bar. Decimals scale with magnitude.' },
  { key: 'change24hPct', label: '24H', width: 62, align: 'r', definition: 'Rolling 24-hour change.' },
  { key: 'drawdownPct', label: 'Drawdown', width: 66, align: 'r', definition: 'FOMO high to structural low. The wick low is tracked separately and never anchors this figure.' },
  { key: 'recoveryPct', label: 'Recovery', width: 66, align: 'r', definition: 'Retrace of the crash range. Structural low = 0%, FOMO high = 100%.' },
  { key: 'recoveryPercentile', label: 'Rec %ile', width: 58, align: 'r', definition: 'Rank of this recovery across the computed universe, 0–100.' },
  { key: 't80Hours', label: 'T80', width: 52, align: 'r', definition: 'Hours from the structural low to 80% recovery. An em-dash means the level was never reached.' },
  { key: 'deleveragingAlphaPct', label: 'Alpha', width: 60, align: 'r', definition: 'Deleveraging alpha: recovery versus the universe median path. Provisional excess-recovery measure, not yet beta-adjusted.' },
  { key: 'alphaZ', label: 'Alpha Z', width: 56, align: 'r', definition: 'Cross-sectional z-score of deleveraging alpha.' },
  { key: 'vsSectorPct', label: 'Sector RS', width: 60, align: 'r', definition: 'Relative strength versus the sector median since the crash low.' },
  { key: 'volumeZ', label: 'Vol Z', width: 50, align: 'r', definition: 'Volume since the structural low, z-scored against equal-length windows before the event. An em-dash means there is not enough pre-event history.' },
  { key: 'takerBuyRatio', label: 'Taker Buy', width: 82, align: 'r', definition: 'Cumulative taker buy ratio since the structural low. Centred on 50%, not zero.' },
]

/** Non-sortable state columns. */
const STATE_COLUMNS = [
  { key: 'crash', label: 'Crash', width: 76 },
  { key: 'recovery', label: 'Recovery', width: 94 },
  { key: 'ema', label: 'EMA State', width: 126 },
] as const

const ROTATION_DROP = new Set<SortKey>(['vsSectorPct', 'volumeZ', 'recoveryPercentile', 'alphaZ'])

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

const QUICK_KEYS = QUICK_FILTERS.map((filter) => filter.key)
/** Rank and symbol identify the row; everything else can be hidden. */
const HIDEABLE = [
  ...COLUMNS.filter((column) => column.key !== 'rotationRank' && column.key !== 'symbol'),
  { key: 'crash', label: 'Crash' },
  { key: 'recovery', label: 'Recovery State' },
  { key: 'ema', label: 'EMA State' },
  { key: 'structure', label: 'Market Structure' },
] as const
type HideableKey = (typeof HIDEABLE)[number]['key']

const liquidityLabel = (floor: string, any: string) => (floor === '0' ? any : `≥ $${floor}M`)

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
      <svg width={width} height={52} viewBox={`0 0 ${width} 52`} className="block compact:h-auto compact:w-full">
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
                fill={reached ? INK.hi : INK.faint}
                fontSize={9.5}
                fontFamily="IBM Plex Mono, monospace"
              >
                {l.level}%
              </text>
              <text
                x={x}
                y={42}
                textAnchor="middle"
                fill={reached ? INK.dim : INK.off}
                fontSize={9.5}
                fontFamily="IBM Plex Mono, monospace"
              >
                {hours(l.t)}
              </text>
            </g>
          )
        })}
        <text x={0} y={52} fill={INK.faint} fontSize={9.5} fontFamily="IBM Plex Mono, monospace">
          CRASH LOW {fmtPrice(crash.structuralLow)}
        </text>
        <text
          x={width}
          y={52}
          textAnchor="end"
          fill={INK.faint}
          fontSize={9.5}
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
  revision,
  watched,
  watchLocked,
  picked,
  onToggleWatch,
  onOpen,
  onClose,
}: {
  asset: RecoveryAsset
  eventId: string | undefined
  revision: number | null
  watched: boolean
  watchLocked: boolean
  /** Chosen by the reader, not the default first row. Decides whether the compact sheet is up. */
  picked: boolean
  onToggleWatch: () => void
  onOpen: () => void
  onClose: () => void
}) {
  const { tr, locale } = useI18n()
  const groups = useMemo(() => metricGroups(asset, true), [asset])
  // Doubles as a prefetch: Enter then opens the detail page from cache.
  const { data: detail, loading: detailLoading, error: detailError } = useSymbolDetail(eventId, asset.symbol, revision)
  const ink = recoveryColor(asset.recovery.recoveryPct)

  return (
    <Panel
      title="Symbol Inspector"
      picked={picked}
      className="inspector absolute inset-y-0 right-0 z-10 w-[396px] overflow-hidden border-l border-rule-2 shadow-[-14px_0_24px_rgba(0,0,0,0.48)]"
      right={
        <div className="flex items-center gap-2">
          <button type="button" className="btn hidden compact:inline-flex" onClick={onClose}>{locale !== 'en' ? zhText(locale, '關閉') : 'Close'}</button>
          <span className="m-hide n text-[9.5px] text-ink-3">J / K</span>
          <span className="m-hide n text-[9.5px] text-ink-3">↵ {locale !== 'en' ? zhText(locale, '查看詳情') : 'full detail'}</span>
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
            <span className="n text-[9.5px] text-ink-3">{locale !== 'en' ? zhText(locale, '輪動') : 'Rotation'} #{asset.rotationRank}</span>
            <span className="n text-[9.5px] text-ink-3">
              {locale !== 'en' ? zhText(locale, '板塊') : 'Sector'} #{asset.relative.sectorRank} / {asset.relative.sectorSize}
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
                      <span className="n text-[9.5px] text-ink-2">{l.k}</span>
                      <span className="n text-[9.5px]" style={{ color: l.c }}>
                        {l.v?.toFixed(1) ?? DASH}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <div className="flex h-[96px] items-center justify-center">
                <span className="n text-[9.5px] text-ink-3" title={detailError?.message}>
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
        <button type="button" className="btn w-24 compact:w-auto" disabled={watchLocked} onClick={onToggleWatch}>
          {watched ? '✓ Watching' : '+ Watchlist'}
        </button>
      </div>
    </Panel>
  )
}

/** An em-dash means no structure reading exists; INCOMPLETE is a published state. */
function StructureCell({ state }: { state: MarketStructureState | undefined }) {
  const { locale } = useI18n()
  return state ? <Badge variant={STRUCTURE_BADGE[state]}>{enumLabel(state, locale)}</Badge> : <span className="dash">{DASH}</span>
}

/* ── page ──────────────────────────────────────────────────────────── */

function RotationNonActiveState() {
  const app = useAppData()
  const { t, tr, locale } = useI18n()
  const health = app.health
  const candidate = signedPct(health?.noEventCandidate?.medianDrawdownPct, 2)
  const now = useNow(15_000)
  const verdict = useEventVerdict()
  // The shell already carries the error itself, with its retry.
  if (app.state === 'ERROR') {
    return <div className="flex flex-1 items-center justify-center"><span className="inact">{t('overview.errorBody')}</span></div>
  }
  if (app.state === 'INITIALIZING') {
    return <div className="flex flex-1 items-center justify-center"><Badge variant="b-load">{t('shell.initializing')}</Badge></div>
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-panel">
      <div className="m-hide shrink-0 border-b border-rule-2 bg-panel-2">
        <div className="rotation-filters flex flex-wrap items-center gap-2 border-b border-rule px-[14px] py-[9px]"><div className="relative flex items-center"><Icon name="search" size={11} color={INK.faint} /><div className="ml-2 flex h-[26px] w-[190px] items-center border border-rule-2 px-2"><span className="n text-[11px] text-[#3A424D]">{t('rotation.searchSymbol')}</span></div></div><div className="h-[18px] w-px bg-rule-2" /><Label>{t('common.sector')}</Label>{SECTORS.map((sector) => <span className="f" key={sector}>{tr(sector)}</span>)}<div className="flex-1" /><Badge variant="b-none">{t('rotation.filtersUnavailable')}</Badge></div>
        <div className="flex items-center gap-2 px-[14px] py-2"><Label>{t('rotation.quick')}</Label><span className="dash">—</span><div className="flex-1" /><Label>{t('rotation.sort')}</Label><span className="dash">—</span></div>
      </div>
      <div className="m-hide flex h-[27px] shrink-0 bg-panel-2">{COLUMNS.map((column) => <div key={column.key} className="lbl flex items-center border-r border-rule px-2" style={{ width: column.width }}>{rotationLabel(column.label, locale)}</div>)}{STATE_COLUMNS.map((column) => <div key={column.key} className="lbl flex items-center border-r border-rule px-2" style={{ width: column.width }}>{rotationLabel(column.label, locale)}</div>)}</div>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-10 compact:px-4 compact:py-10">
        <Icon name="search" size={34} color="#2F3946" width={1.3} />
        <div className="text-center"><div className="text-[13px] font-semibold tracking-[.05em] text-ink-hi">{t(verdict === 'PENDING' ? 'overview.pendingTitle' : verdict === 'UNKNOWN' ? 'overview.unknownTitle' : 'rotation.noActiveTitle')}</div><div className="mt-2.5 max-w-[520px] text-[11px] leading-[1.65] text-ink-3">{t(verdict === 'PENDING' ? 'overview.pendingBody' : verdict === 'UNKNOWN' ? 'overview.unknownBody' : 'rotation.noActiveBody')}</div></div>
        <div className="m-stats mt-1.5 flex border border-rule-2 bg-panel compact:w-full">
          {[
            [t('rotation.liveMonitoring'), t(verdict === 'UNKNOWN' ? 'shell.unknown' : 'shell.active'), verdict === 'UNKNOWN' ? INK.amber : INK.up],
            [t('common.universe'), String(health?.universe.discovered ?? DASH), INK.hi],
            [t('rotation.latestCandidateDd'), candidate, INK.base],
            [t('rotation.nextEvaluation'), `${utcTime(nextBarClose(now))} UTC`, INK.base],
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
  const repo = useRepository()
  const scope = useEventScope(params.get('event'))
  const { event, historical, revision } = scope
  const verdict = useEventVerdict()
  const watchlist = useWatchlist()
  const archive = useEventStructure(scope)
  const live = usePollingSnapshot(
    repo.getMarketStructure ? () => repo.getMarketStructure!() : undefined,
    'rotation-structure',
    30_000,
    Boolean(event) && !historical && Boolean(repo.getMarketStructure),
  )
  const structure = historical ? archive : live

  const filters = useMemo(() => parseRotationFilters(params), [params])
  const { sector, quick, sortKey, sortDir, search } = filters
  const selected = params.get('symbol')
  const hidden = useMemo(() => {
    const requested = new Set(params.get('hide')?.split(',') ?? [])
    return HIDEABLE.map((column) => column.key).filter((key) => requested.has(key))
  }, [params])
  const shows = (key: string) => !hidden.includes(key as HideableKey)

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

  const rotation = useRotation(event ? rotationQuery(event.id, filters) : null, revision, historical)
  const { data, snapshot, loading } = rotation
  const alignedStructure = !historical || archive.data?.barCloseAt === snapshot?.computedAt ? structure.data : null
  const structureBySymbol = useMemo(() => new Map((alignedStructure?.rows ?? []).map((row) => [row.symbol, row])), [alignedStructure])
  const counts = useQuickFilterCounts(event ? rotationBaseQuery(event.id, filters) : null, QUICK_KEYS, revision).data ?? {}
  const rows = useMemo(() => data?.rows ?? [], [data])
  const openSymbol = (symbol: string) => navigate(symbolPath(symbol, 'rotation', historical ? event?.id : null))
  const clearFilters = () => patch({ quick: null, sector: null, q: null, liq: null, crash: null, rec: null, ema: null })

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
    const row = rowRefs.current.get(selectedAsset.symbol)
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
  }, [selectedAsset])

  const move = useCallback(
    (delta: number) => {
      if (!rows.length) return
      const next = Math.min(rows.length - 1, Math.max(0, cursorIndex + delta))
      select(rows[next].symbol, true)
    },
    [rows, cursorIndex, select],
  )

  useHotkeys({
    '/': () => {
      searchRef.current?.focus()
      searchRef.current?.select()
    },
    Escape: search ? () => patch({ q: null }) : undefined,
    j: () => move(1),
    ArrowDown: () => move(1),
    k: () => move(-1),
    ArrowUp: () => move(-1),
    Enter: selectedAsset ? () => openSymbol(selectedAsset.symbol) : undefined,
    w: selectedAsset ? () => watchlist.toggle(selectedAsset.symbol) : undefined,
    m: () => navigate(historical && event ? `/map?event=${encodeURIComponent(event.id)}` : '/map'),
  })

  const onSort = (key: SortKey) => {
    if (key === sortKey) {
      patch({ dir: sortDir === 'asc' ? 'desc' : 'asc' })
    } else {
      // Rank and symbol read ascending; every metric reads best-first.
      patch({ sort: key, dir: key === 'rotationRank' || key === 'symbol' ? 'asc' : 'desc' })
    }
  }

  const filterSummary = (values: readonly string[]) =>
    values.length === 0 ? t('rotation.all') : values.length === 1 ? tr(values[0]) : String(values.length)
  const columns = COLUMNS.filter((column) => shows(column.key))
  const stateColumns = STATE_COLUMNS.filter((column) => shows(column.key))
  const columnCount = columns.length + stateColumns.length + (shows('structure') ? 1 : 0)

  const sortLabel = rotationLabel(COLUMNS.find((c) => c.key === sortKey)?.label ?? 'Rank', locale)

  return (
    <AppShell
      module={t('shell.rotation')}
      navFooter={
        <div className="border-t border-rule px-3 py-[10px]">
          <Label className="mb-2 block">{t('rotation.savedScreens')}</Label>
          {[
            { k: t('rotation.ema200Reclaims'), key: 'EMA200_RECLAIM' as const },
            { k: t('rotation.extremeCrash'), key: 'EXTREME_CRASH' as const },
            { k: t('rotation.highAlpha'), key: 'HIGH_ALPHA' as const },
          ].map((s) => (
            <button
              key={s.key}
              type="button"
              disabled={!event}
              aria-pressed={quick === s.key}
              onClick={() => patch({ quick: quick === s.key ? null : s.key })}
              className="flex w-full cursor-pointer items-center justify-between py-1 text-ink-2 hover:text-ink-hi disabled:cursor-default"
            >
              <span className={`font-sans text-[10.5px] leading-none ${quick === s.key ? 'text-ink-hi' : ''}`}>{s.k}</span>
              <span className="n text-[9.5px] text-ink-3">{counts[s.key] ?? DASH}</span>
            </button>
          ))}
        </div>
      }
      status={[
        { key: t('shell.event'), value: event?.id ?? (verdict === 'NONE' && !historical ? t('shell.none') : verdict === 'PENDING' && !historical ? t('shell.pending') : t('shell.unknown')) },
        { key: t('common.interval'), value: event?.interval ?? '15m' },
        { key: t('rotation.rows'), value: data ? `${data.matched} / ${data.universeSize}` : DASH },
        { key: event ? t('common.lastCalc') : t('common.lastPoll'), value: snapshotStamp(snapshot?.computedAt ?? (event ? null : app.lastPolledAt)) },
      ]}
      keys={[
        { key: 'J K', action: locale !== 'en' ? zhText(locale, '移動') : 'Move' },
        { key: '↵', action: locale !== 'en' ? zhText(locale, '詳情') : 'Detail' },
        { key: 'W', action: locale !== 'en' ? zhText(locale, '觀察') : 'Watch' },
        { key: '/', action: t('common.search') },
      ]}
    >
      <HistoricalEventRibbon scope={scope} onReturn={() => patch({ event: null, symbol: null })} />
      {!event ? (scope.historical ? <EventScopeFallback scope={scope} onReturn={() => patch({ event: null })} /> : <RotationNonActiveState />) : <>
      {/* ── filter bar ───────────────────────────────────────────── */}
      <div className="shrink-0 border-b border-rule-2 bg-panel-2">
        <div className="rotation-filters flex flex-wrap items-center gap-2 border-b border-rule px-[14px] py-[9px]">
          <div className="relative flex items-center compact:w-full">
            <span className="pointer-events-none absolute left-2">
              <Icon name="search" size={11} color={INK.faint} />
            </span>
            <input
              ref={searchRef}
              className="q compact:w-full"
              type="text"
              placeholder={t('rotation.searchSymbol')}
              value={search}
              onChange={(e) => patch({ q: e.target.value.toUpperCase() || null })}
            />
          </div>
          <div className="m-hide h-[18px] w-px bg-rule-2" />
          <Label className="m-hide">{t('common.sector')}</Label>
          <div className="m-strip flex gap-1 compact:-mx-[14px] compact:w-[calc(100%+28px)] compact:px-[14px]">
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
          <div className="m-strip ml-auto flex flex-wrap items-center gap-1.5 compact:-mx-[14px] compact:w-[calc(100%+28px)] compact:flex-nowrap compact:px-[14px]">
            <FilterMenu
              label={t('rotation.liquidity')}
              value={liquidityLabel(filters.liquidity, t('rotation.anyLiquidity'))}
              options={LIQUIDITY_VALUES.map((value) => ({ value, label: liquidityLabel(value, t('rotation.anyLiquidity')) }))}
              selected={[filters.liquidity]}
              onToggle={(value) => patch({ liq: value === DEFAULT_LIQUIDITY ? null : value })}
              single
            />
            <FilterMenu
              label={t('rotation.crash')}
              value={filterSummary(filters.crash)}
              options={CRASH_VALUES.map((value) => ({ value, label: tr(value) }))}
              selected={filters.crash}
              onToggle={(value) => patch({ crash: toggleValue(filters.crash, value) })}
              reset={{ label: t('rotation.all'), run: () => patch({ crash: null }) }}
            />
            <FilterMenu
              label={t('rotation.recovery')}
              value={filterSummary(filters.recovery)}
              options={RECOVERY_VALUES.map((value) => ({ value, label: tr(recoveryLabel(value)) }))}
              selected={filters.recovery}
              onToggle={(value) => patch({ rec: toggleValue(filters.recovery, value) })}
              reset={{ label: t('rotation.all'), run: () => patch({ rec: null }) }}
            />
            <FilterMenu
              label="EMA"
              value={filterSummary(filters.ema)}
              options={EMA_VALUES.map((value) => ({ value, label: tr(value) }))}
              selected={filters.ema}
              onToggle={(value) => patch({ ema: toggleValue(filters.ema, value) })}
              reset={{ label: t('rotation.all'), run: () => patch({ ema: null }) }}
            />
            <FilterMenu
              label={t('rotation.columns')}
              value={hidden.length ? `${HIDEABLE.length - hidden.length} / ${HIDEABLE.length}` : undefined}
              options={HIDEABLE.map((column) => ({ value: column.key, label: rotationLabel(column.label, locale) }))}
              selected={HIDEABLE.map((column) => column.key).filter((key) => !hidden.includes(key))}
              onToggle={(value) => patch({ hide: toggleValue(hidden, value) })}
              reset={{ label: t('rotation.showAllColumns'), run: () => patch({ hide: null }) }}
              icon={<Icon name="columns" size={10} color={INK.dim} />}
              dashed
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-[14px] py-2">
          <Label className="m-hide">{t('rotation.quick')}</Label>
          <div className="m-strip flex flex-wrap gap-1 compact:-mx-[14px] compact:w-[calc(100%+28px)] compact:flex-nowrap compact:px-[14px]">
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
          <div className="m-hide flex-1" />
          <span className="n text-[10.5px] text-ink-2">
            {data ? (locale !== 'en' ? (locale === 'zh-CN' ? `${data.matched} / ${data.universeSize} 个标的符合条件` : `${data.matched} / ${data.universeSize} 個標的符合條件`) : `${data.matched} of ${data.universeSize} symbols match`) : DASH}
          </span>
          <div className="h-4 w-px bg-rule-2" />
          <span className="n text-[10.5px] text-ink-3">{locale !== 'en' ? zhText(locale, '排序依據') : 'sorted by'}</span>
          <span className="n text-[10.5px]" style={{ color: INK.amber }}>
            {sortLabel} {sortDir}
          </span>
        </div>
      </div>

      <SnapshotNotice title={t('rotation.queryError')} results={[rotation]} />
      {structure.error ? <SnapshotNotice title={t('rotation.structureError')} results={[structure]} /> : null}

      {/* ── split view ───────────────────────────────────────────── */}
      <div className="relative flex min-h-0 flex-1 compact:min-h-[min(420px,75dvh)] compact:shrink-0">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel">
          <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
            <table className="rt rotation-table w-full">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th
                      key={c.key}
                      className={`${c.align === 'l' ? 'l' : ''} ${sortKey === c.key ? 'act' : ''} ${ROTATION_DROP.has(c.key) ? 'drop-1280' : ''}`}
                      style={{ width: c.width }}
                      aria-sort={sortKey === c.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
                    >
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button type="button" className="w-full text-inherit" style={{ textAlign: 'inherit' }} onClick={() => onSort(c.key)}>
                            {rotationLabel(c.label, locale)}
                            {sortKey === c.key ? (sortDir === 'asc' ? ' ▴' : ' ▾') : ''}
                          </button>
                        </TooltipTrigger>
                        <TooltipContent>{c.definition}</TooltipContent>
                      </Tooltip>
                    </th>
                  ))}
                  {stateColumns.map((c) => (
                    <th key={c.key} style={{ width: c.width, cursor: 'default' }}>
                      {rotationLabel(c.label, locale)}
                    </th>
                  ))}
                  {shows('structure') ? <th className="l fence" style={{ width: 130, cursor: 'default' }}>{historical ? (locale !== 'en' ? zhText(locale, '事件當時的市場結構') : 'Archived state') : rotationLabel('Market Structure', locale)}</th> : null}
                </tr>
              </thead>
              <tbody>
                {loading
                  ? Array.from({ length: 16 }, (_, i) => (
                      <tr key={i}>
                        <td colSpan={columnCount} className="!p-0">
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
                          tabIndex={isSel ? 0 : -1}
                          aria-current={isSel ? 'true' : undefined}
                          onClick={() => select(a.symbol)}
                          onDoubleClick={() => openSymbol(a.symbol)}
                        >
                          <td className="l text-[10px]" style={{ color: INK.faint }}>
                            {a.rotationRank}
                          </td>
                          <td className="l">
                            <div className="flex items-baseline gap-[5px]">
                              <span className="text-[11.5px] font-medium text-ink-hi">{a.base}</span>
                              <span
                                className="text-[9.5px] tracking-[0.05em]"
                                style={{ color: INK.off }}
                              >
                                {tr(a.sector)}
                              </span>
                            </div>
                          </td>
                          {shows('lastPrice') ? <td style={{ color: INK.hi }}>{fmtPrice(a.lastPrice)}</td> : null}
                          {shows('change24hPct') ? <td className={tone(a.change24hPct)}>{signedPct(a.change24hPct)}</td> : null}
                          {shows('drawdownPct') ? <td className="dn">{signedPct(a.crash.drawdownPct)}</td> : null}
                          {shows('recoveryPct') ? (
                            <td style={{ color: recoveryColor(a.recovery.recoveryPct), fontWeight: 500 }}>
                              {pct(a.recovery.recoveryPct)}
                            </td>
                          ) : null}
                          {shows('recoveryPercentile') ? (
                            <td className="drop-1280" style={{ color: INK.dim }}>
                              {percentile(a.recovery.recoveryPercentile)}
                            </td>
                          ) : null}
                          {shows('t80Hours') ? (
                            <td style={{ color: t80Color(a.recovery.t80Hours) }}>{hours(a.recovery.t80Hours)}</td>
                          ) : null}
                          {shows('deleveragingAlphaPct') ? (
                            <td className={tone(a.relative.deleveragingAlphaPct)} style={{ fontWeight: 500 }}>
                              {signedPct(a.relative.deleveragingAlphaPct)}
                            </td>
                          ) : null}
                          {shows('alphaZ') ? (
                            <td className={`${tone(a.relative.alphaZ)} drop-1280`} style={{ opacity: 0.8 }}>
                              {sigma(a.relative.alphaZ).replace('σ', '')}
                            </td>
                          ) : null}
                          {shows('vsSectorPct') ? (
                            <td className={`${tone(a.relative.vsSectorPct)} drop-1280`}>
                              {signedPct(a.relative.vsSectorPct)}
                            </td>
                          ) : null}
                          {shows('volumeZ') ? (
                            <td className={`${volumeTone(a.flow.volumeZ)} drop-1280`}>
                              {sigma(a.flow.volumeZ).replace('σ', '')}
                            </td>
                          ) : null}
                          {shows('takerBuyRatio') ? (
                            <td>
                              <div className="flex items-center justify-end gap-[6px]">
                                {a.flow.takerBuyRatio === null ? null : (
                                  <MiniBar
                                    width={34}
                                    height={7}
                                    value={a.flow.takerBuyRatio * 100}
                                    color={takerColor(a.flow.takerBuyRatio)}
                                    midpoint
                                  />
                                )}
                                <span style={{ color: takerColor(a.flow.takerBuyRatio) }}>
                                  {takerPct(a.flow.takerBuyRatio)}
                                </span>
                              </div>
                            </td>
                          ) : null}
                          {shows('crash') ? (
                            <td>
                              <Badge variant={crashClass(a.crash.severity)}>{a.crash.severity}</Badge>
                            </td>
                          ) : null}
                          {shows('recovery') ? (
                            <td>
                              <Badge variant={recoveryClass(a.recovery.state)}>{recoveryLabel(a.recovery.state)}</Badge>
                            </td>
                          ) : null}
                          {shows('ema') ? (
                            <td>
                              <Badge variant={emaClass(a.trend.state)} title={tr(emaDefinition(a.trend.state))}>
                                {tr(emaShort(a.trend.state))}
                              </Badge>
                            </td>
                          ) : null}
                          {shows('structure') ? (
                            <td className="l fence">
                              <StructureCell state={structureBySymbol.get(a.symbol)?.state} />
                            </td>
                          ) : null}
                        </tr>
                      )
                    })}
              </tbody>
            </table>
            {data && rows.length === 0 ? (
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
                        <span className="n text-ink-2">{search || sector}</span> with the current
                        liquidity and state filters.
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
                      Drop “{QUICK_FILTERS.find((q) => q.key === quick)?.label}”
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn"
                    onClick={clearFilters}
                  >
                    Clear all filters
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* aggregates over the FILTERED set */}
          <div className="m-strip flex h-[30px] shrink-0 items-center border-t border-rule-2 bg-panel-2 compact:h-9">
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
            eventId={event.id}
            revision={revision}
            watched={watchlist.has(selectedAsset.symbol)}
            watchLocked={watchlist.locked(selectedAsset.symbol)}
            onToggleWatch={() => watchlist.toggle(selectedAsset.symbol)}
            onOpen={() => openSymbol(selectedAsset.symbol)}
            picked={selectedAsset.symbol === selected}
            onClose={() => patch({ symbol: null })}
          />
        ) : (
          <Panel title="Symbol Inspector" picked={false} className="inspector absolute inset-y-0 right-0 z-10 w-[396px] border-l border-rule-2 shadow-[-14px_0_24px_rgba(0,0,0,0.48)]">
            <div className="flex flex-1 items-center justify-center">
              <span className="n text-[10.5px] text-ink-3">{locale !== 'en' ? zhText(locale, '選擇一列以檢視') : 'Select a row to inspect'}</span>
            </div>
          </Panel>
        )}
      </div>
      </>}
    </AppShell>
  )
}
