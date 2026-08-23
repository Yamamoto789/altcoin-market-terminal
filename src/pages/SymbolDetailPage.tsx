/**
 * Symbol Detail — the deep dive, reached from a row, a bubble or the
 * watchlist. Esc returns to where you came from.
 *
 * Every analytical state on this page (levels, markers, EMA state) is
 * SUPPLIED by the repository. The chart draws them; it does not decide them.
 */

import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import {
  Badge,
  ErrorBanner,
  EmptyState,
  Label,
  MetricGroup,
  Panel,
  StatCell,
} from '@/components/primitives'
import { Icon } from '@/components/primitives/Icon'
import { MarkerLegend, PriceChart, type CrosshairBar } from '@/components/charts/PriceChart'
import {
  RS_COLORS,
  RecoveryPathChart,
  RelativeStrengthChart,
} from '@/components/charts/Statistical'
import { useActiveEvent, useSymbolDetail, useWatchlist } from '@/data/hooks'
import { useAppData } from '@/data/app-state'
import { useI18n } from '@/i18n'
import { metricGroups } from '@/design/metricGroups'
import {
  INK,
  crashClass,
  emaClass,
  emaDefinition,
  emaShort,
  recoveryClass,
  recoveryColor,
  recoveryLabel,
  tone,
} from '@/design/state'
import {
  DASH,
  hours,
  notional,
  pct,
  percentile,
  price as fmtPrice,
  signedPct,
  sigma,
  utcTime,
} from '@/design/format'
import type { RecoveryLevel, SymbolDetail } from '@contracts/types'

const LEVEL_META: Record<string, { label: string; color: string; order: number }> = {
  FOMO_HIGH: { label: 'FOMO high', color: '#E4EAF2', order: 0 },
  R100: { label: 'Recovery 100%', color: '#3E4A56', order: 1 },
  R80: { label: 'Recovery 80%', color: '#3EB88C', order: 2 },
  R50: { label: 'Recovery 50%', color: '#C99A3A', order: 3 },
  R25: { label: 'Recovery 25%', color: '#CE7A45', order: 4 },
  STRUCTURAL_LOW: { label: 'Structural low', color: '#B84F49', order: 5 },
  WICK_LOW: { label: 'Wick low', color: '#7A3733', order: 6 },
}

function levelKey(l: RecoveryLevel) {
  if (l.kind === 'RECOVERY') return `R${l.pct}`
  if (l.kind === 'FOMO_HIGH') return 'FOMO_HIGH'
  return l.kind
}

function StructureLevels({ detail }: { detail: SymbolDetail }) {
  const { t } = useI18n()
  const { asset, series } = detail
  const rows = useMemo(() => {
    const fromLevels = series.levels.map((l) => {
      const key = levelKey(l)
      const meta = LEVEL_META[key] ?? { label: key, color: INK.faint, order: 9 }
      return { label: meta.label, color: meta.color, price: l.price, order: meta.order }
    })
    // The FOMO high and R100 are the same price by definition; the canvas
    // lists both so the reader can see that they coincide.
    if (!fromLevels.some((r) => r.order === 1)) {
      fromLevels.push({
        label: 'Recovery 100%',
        color: LEVEL_META.R100.color,
        price: asset.crash.fomoHigh,
        order: 1,
      })
    }
    fromLevels.push(
      { label: 'EMA20', color: INK.ema20, price: asset.trend.ema20, order: 7 },
      { label: 'EMA200', color: INK.ema200, price: asset.trend.ema200, order: 8 },
    )
    return fromLevels.sort((a, b) => a.order - b.order)
  }, [series.levels, asset])

  return (
    <>
      <div className="ph">
        <span className="pt">{t('symbol.structureLevels')}</span>
        <span className="n text-[9.5px] text-ink-3">{t('symbol.distanceFromLast')}</span>
      </div>
      {rows.map((r) => {
        const d = ((asset.lastPrice - r.price) / r.price) * 100
        return (
          <div
            key={r.label}
            className="flex h-[23px] items-center gap-2 border-b border-[#0F1318] px-3"
          >
            <span className="block h-[2px] w-[11px] shrink-0" style={{ background: r.color }} />
            <span className="flex-1 font-sans text-[10px] leading-none text-ink-2">{r.label}</span>
            <span className="n w-[82px] text-right text-[10.5px] text-ink-hi">
              {fmtPrice(r.price)}
            </span>
            <span
              className="n w-14 text-right text-[10px]"
              style={{ color: d > 0 ? INK.up : INK.down }}
            >
              {signedPct(d)}
            </span>
          </div>
        )
      })}
    </>
  )
}

export default function SymbolDetailPage() {
  const { symbol = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const app = useAppData()
  const { t } = useI18n()
  const { data: event } = useActiveEvent()
  const { data: detail, loading, error } = useSymbolDetail(event?.id, symbol)
  const { symbols: watchlist, toggle: toggleWatch } = useWatchlist()
  const [bar, setBar] = useState<CrosshairBar | null>(null)

  const back = params.get('from') === 'map' ? '/map' : '/rotation'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.tagName === 'INPUT' || t?.isContentEditable) return
      if (e.key === 'Escape') {
        e.preventDefault()
        navigate(`${back}?symbol=${symbol}`)
      }
      if (e.key === 'w' || e.key === 'W') {
        e.preventDefault()
        toggleWatch(symbol)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, back, symbol, toggleWatch])

  const asset = detail?.asset
  const groups = useMemo(() => (asset ? metricGroups(asset) : []), [asset])
  const recInk = asset ? recoveryColor(asset.recovery.recoveryPct) : INK.base

  const readout = useMemo(() => {
    if (!detail) return null
    const i = detail.series.candles.length - 1
    const last = detail.series.candles[i]
    return (
      bar ?? {
        o: last.o,
        h: last.h,
        l: last.l,
        c: last.c,
        ema20: detail.series.ema20[i],
        ema200: detail.series.ema200[i],
      }
    )
  }, [detail, bar])

  return (
    <AppShell
      module={t('symbol.detail')}
      watchCount={watchlist.length}
      navFooter={
        detail ? (
          <div className="border-t border-rule px-3 py-[11px]">
            <Label className="mb-2 block">{t('symbol.chartLayers')}</Label>
            {[
              { k: 'EMA20', c: INK.ema20, v: fmtPrice(detail.asset.trend.ema20) },
              { k: 'EMA200', c: INK.ema200, v: fmtPrice(detail.asset.trend.ema200) },
              { k: t('symbol.fomoHigh'), c: '#3E4A56', v: fmtPrice(detail.asset.crash.fomoHigh) },
              { k: t('symbol.recoveryLevels'), c: INK.amber, v: '25/50/80' },
              { k: t('symbol.structuralLow'), c: '#B84F49', v: fmtPrice(detail.asset.crash.structuralLow) },
              { k: t('symbol.wickLow'), c: '#7A3733', v: fmtPrice(detail.asset.crash.wickLow) },
            ].map((l) => (
              <div key={l.k} className="flex items-center gap-[7px] py-[3.5px]">
                <span className="block h-[2px] w-3 shrink-0" style={{ background: l.c }} />
                <span className="n flex-1 text-[9.5px] text-ink-2">{l.k}</span>
                <span className="n text-[9px] text-ink-3">{l.v}</span>
              </div>
            ))}
          </div>
        ) : undefined
      }
      status={[
        { key: t('common.symbol'), value: symbol },
        { key: t('common.interval'), value: detail?.series.interval ?? DASH },
        { key: t('symbol.bars'), value: detail ? String(detail.series.candles.length) : DASH },
        { key: t('shell.event'), value: app.state === 'NO_ACTIVE_EVENT' ? t('shell.none') : event?.id ?? DASH },
      ]}
      keys={[
        { key: 'Esc', action: t('common.back') },
        { key: 'W', action: t('shell.watchlist') },
        { key: 'J K', action: t('symbol.nextSymbol') },
      ]}
    >
      {error ? (
        <ErrorBanner
          title={`Could not load ${symbol}`}
          detail={error.message}
          action={
            <button type="button" className="btn" onClick={() => navigate(back)}>
              Back to Rotation
            </button>
          }
        />
      ) : null}

      {app.state !== 'ACTIVE_EVENT' ? (
        app.state === 'ERROR' ? (
          <div className="flex flex-1 flex-col"><ErrorBanner title={t('overview.errorTitle')} detail={app.error?.message} /><EmptyState title={t('overview.errorTitle')} body={t('overview.errorBody')} icon="event" /></div>
        ) : app.state === 'INITIALIZING' ? (
          <div className="flex flex-1 items-center justify-center"><Badge variant="b-load">{t('shell.initializing')}</Badge></div>
        ) : (
          <EmptyState title={t('symbol.noEventTitle')} body={t('symbol.noEventBody')} icon="event" actions={<button type="button" className="btn" onClick={() => navigate('/rotation')}>{t('shell.rotation')}</button>} />
        )
      ) : loading || !detail || !asset || !readout ? (
        <div className="flex flex-1 items-center justify-center">
          <span className="n text-[10.5px] text-ink-3">{t('symbol.loading')}</span>
        </div>
      ) : (
        <>
          {/* ── symbol header ─────────────────────────────────────── */}
          <div className="flex h-[92px] shrink-0 items-stretch border-b border-rule-2 bg-panel">
            <div className="flex w-[330px] shrink-0 flex-col justify-center gap-[9px] px-[18px] py-3">
              <div className="flex items-baseline gap-[10px]">
                <button
                  type="button"
                  onClick={() => navigate(back)}
                  className="mr-1 cursor-pointer"
                  aria-label="Back"
                >
                  <Icon name="arrowLeft" size={12} color={INK.dim} />
                </button>
                <span className="n text-[23px] font-semibold tracking-[0.01em] text-ink-hi">
                  {asset.symbol}
                </span>
                <span className="n text-[10px] text-ink-3">{asset.sector} · USDT-M PERP</span>
              </div>
              <div className="flex items-baseline gap-[10px]">
                <span className="n text-[19px] text-ink-hi">{fmtPrice(asset.lastPrice)}</span>
                <span className={`n text-[13px] ${tone(asset.change24hPct)}`}>
                  {signedPct(asset.change24hPct)}
                </span>
                <span className="n text-[10px] text-ink-3">24h</span>
                <span className="n text-[10px] text-ink-3">
                  · vol {notional(asset.quoteVolume24h)}
                </span>
              </div>
            </div>
            <div className="flex flex-1 items-stretch">
              <StatCell
                label={t('symbol.recovery')}
                value={pct(asset.recovery.recoveryPct)}
                sub={`max ${pct(asset.recovery.maxRecoveryPct)}`}
                color={recInk}
                size={17}
              />
              <StatCell
                label={t('symbol.recoveryRank')}
                value={`#${asset.recovery.recoveryRank}`}
                sub={`of ${event?.universeSize ?? DASH} · P${percentile(
                  asset.recovery.recoveryPercentile,
                )}`}
                size={17}
              />
              <StatCell
                label={t('symbol.sectorRank')}
                value={`#${asset.relative.sectorRank}`}
                sub={`${asset.sector} · of ${asset.relative.sectorSize}`}
                size={17}
              />
              <StatCell
                label={t('symbol.drawdown')}
                value={signedPct(asset.crash.drawdownPct)}
                sub={`wick ${signedPct(asset.crash.wickDrawdownPct)}`}
                color={INK.down}
                size={17}
              />
              <StatCell
                label={t('symbol.alpha')}
                value={signedPct(asset.relative.deleveragingAlphaPct)}
                sub={`${sigma(asset.relative.alphaZ)} cross-section`}
                color={asset.relative.deleveragingAlphaPct > 0 ? INK.up : INK.down}
                size={17}
              />
              <StatCell
                label="T80"
                value={hours(asset.recovery.t80Hours)}
                sub={asset.recovery.t80Hours === null ? 'never reached' : 'to 80% recovery'}
                color={asset.recovery.t80Hours === null ? INK.faint : INK.hi}
                size={17}
              />
            </div>
            <div className="flex w-[214px] shrink-0 flex-col justify-center gap-2 border-l border-rule px-[14px] py-3">
              <div className="flex flex-wrap gap-[5px]">
                <Badge
                  variant={emaClass(asset.trend.state)}
                  style={{ fontSize: 10, padding: '4px 6px' }}
                  title={emaDefinition(asset.trend.state)}
                >
                  {emaShort(asset.trend.state)}
                </Badge>
                <Badge
                  variant={recoveryClass(asset.recovery.state)}
                  style={{ fontSize: 10, padding: '4px 6px' }}
                >
                  {recoveryLabel(asset.recovery.state)}
                </Badge>
                <Badge
                  variant={crashClass(asset.crash.severity)}
                  style={{ fontSize: 10, padding: '4px 6px' }}
                >
                  {asset.crash.severity}
                </Badge>
              </div>
              <div className="mt-[2px] flex gap-[7px]">
                <button
                  type="button"
                  className="btn pri flex-1"
                  onClick={() => toggleWatch(asset.symbol)}
                >
                  {watchlist.includes(asset.symbol) ? '✓ Watching' : '+ Watchlist'}
                </button>
                <button type="button" className="btn">
                  Alert
                </button>
              </div>
            </div>
          </div>

          <div className="flex min-h-0 flex-1">
            {/* ── chart column ────────────────────────────────────── */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-rule-2 bg-panel">
              <div className="ph" style={{ height: 30 }}>
                <div className="flex items-center gap-[14px]">
                  <span className="n text-[11px] font-medium text-ink-hi">{asset.symbol}</span>
                  <div className="flex gap-px">
                    {(['5m', '15m', '1h', '4h', '1d'] as const).map((iv) => (
                      <span
                        key={iv}
                        className={`iv ${iv === detail.series.interval ? 'on' : ''}`}
                        title={
                          iv === detail.series.interval
                            ? undefined
                            : 'The MVP model runs on 15m; other intervals arrive with the live backend.'
                        }
                      >
                        {iv}
                      </span>
                    ))}
                  </div>
                  <span className="n text-[10px] text-ink-2">
                    O {fmtPrice(readout.o)} H {fmtPrice(readout.h)} L {fmtPrice(readout.l)} C{' '}
                    {fmtPrice(readout.c)}
                  </span>
                  <span className="n text-[10px]" style={{ color: INK.ema20 }}>
                    EMA20 {fmtPrice(readout.ema20)}
                  </span>
                  <span className="n text-[10px]" style={{ color: INK.ema200 }}>
                    EMA200 {fmtPrice(readout.ema200)}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="n text-[9.5px] text-ink-3">
                    recovery levels 25 / 50 / 80 / 100
                  </span>
                  <span className="n text-[9.5px] text-ink-3">
                    {detail.series.candles.length} bars
                  </span>
                </div>
              </div>

              <div className="min-h-0 flex-1">
                <PriceChart series={detail.series} height={640} onCrosshair={setBar} />
              </div>

              <MarkerLegend series={detail.series} />

              <div className="flex h-[192px] shrink-0 border-t border-rule-2">
                <Panel
                  title={t('symbol.relativeStrength')}
                  note="normalised at crash low = 100"
                  className="min-w-0 flex-1 basis-0 border-r border-rule-2"
                >
                  <div className="flex-1 px-3 pt-[10px]">
                    <RelativeStrengthChart
                      series={detail.relativeStrength}
                      symbolColor={recInk}
                      height={112}
                    />
                  </div>
                  <div className="flex gap-0 px-3 pt-1 pb-[10px]">
                    {[
                      {
                        k: asset.base,
                        c: recInk,
                        v: detail.relativeStrength.symbol.at(-1),
                      },
                      { k: 'BTC', c: RS_COLORS.btc, v: detail.relativeStrength.btc.at(-1) },
                      { k: 'ETH', c: RS_COLORS.eth, v: detail.relativeStrength.eth.at(-1) },
                      {
                        k: 'Sector median',
                        c: RS_COLORS.sector,
                        v: detail.relativeStrength.sectorMedian.at(-1),
                      },
                    ].map((l) => (
                      <div key={l.k} className="flex flex-1 flex-col gap-1">
                        <div className="flex items-center gap-[6px]">
                          <span
                            className="block h-[2px] w-[11px]"
                            style={{ background: l.c }}
                          />
                          <span className="n text-[9.5px] text-ink-2">{l.k}</span>
                        </div>
                        <span className="n text-[12px]" style={{ color: l.c }}>
                          {l.v?.toFixed(1) ?? DASH}
                        </span>
                      </div>
                    ))}
                  </div>
                </Panel>

                <Panel
                  title={t('symbol.recoveryPath')}
                  note="hours from crash low"
                  className="min-w-0 flex-1 basis-0"
                >
                  <div className="flex min-h-0 flex-1">
                    <div className="w-[196px] shrink-0 border-r border-rule py-2">
                      {(
                        [
                          { k: 'CRASH LOW', t: 0 as number | null, level: 0 },
                          { k: 'T25', t: asset.recovery.t25Hours, level: 25 },
                          { k: 'T50', t: asset.recovery.t50Hours, level: 50 },
                          { k: 'T80', t: asset.recovery.t80Hours, level: 80 },
                          { k: 'T100', t: asset.recovery.t100Hours, level: 100 },
                        ] as const
                      ).map((s, i, arr) => {
                        const reached = s.t !== null
                        const ink = reached
                          ? s.level === 0
                            ? '#B84F49'
                            : recoveryColor(s.level)
                          : INK.off
                        const prev = arr
                          .slice(0, i)
                          .reverse()
                          .find((p) => p.t !== null)
                        const delta =
                          reached && prev && prev.t !== null && i > 0
                            ? `+${((s.t as number) - (prev.t as number)).toFixed(1)}h`
                            : reached
                              ? ''
                              : 'not hit'
                        return (
                          <div key={s.k} className="flex items-center gap-2 px-3 py-[4.5px]">
                            <span
                              className="block h-[6px] w-[6px] shrink-0 rounded-full"
                              style={{ background: ink }}
                            />
                            <span
                              className="n w-[52px] text-[10px]"
                              style={{ color: reached ? INK.base : INK.faint }}
                            >
                              {s.k}
                            </span>
                            <span
                              className="n flex-1 text-right text-[11px]"
                              style={{ color: ink }}
                            >
                              {s.level === 0 ? '0.0h' : hours(s.t)}
                            </span>
                            <span className="n w-11 text-right text-[9px] text-ink-3">
                              {delta}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                    <div className="min-w-0 flex-1 px-3 pt-2">
                      <RecoveryPathChart
                        path={detail.recoveryPath}
                        recoveryPct={asset.recovery.recoveryPct}
                        milestones={[
                          { level: 25, hours: asset.recovery.t25Hours },
                          { level: 50, hours: asset.recovery.t50Hours },
                          { level: 80, hours: asset.recovery.t80Hours },
                          { level: 100, hours: asset.recovery.t100Hours },
                        ]}
                      />
                    </div>
                  </div>
                </Panel>
              </div>
            </div>

            {/* ── metrics column ──────────────────────────────────── */}
            <div className="flex w-[380px] shrink-0 flex-col overflow-auto bg-panel">
              <StructureLevels detail={detail} />
              {groups.map((g) => (
                <MetricGroup
                  key={g.title}
                  title={g.title}
                  accent={g.accent}
                  note={g.note}
                  rows={g.rows}
                />
              ))}
              <div className="border-t border-rule px-3 py-[10px]">
                <span className="n text-[9px] leading-[1.5] text-ink-3">
                  Last computed {utcTime(detail.asset.updatedAt)} UTC · all states supplied by the
                  repository, none derived in the client.
                </span>
              </div>
            </div>
          </div>
        </>
      )}
    </AppShell>
  )
}
