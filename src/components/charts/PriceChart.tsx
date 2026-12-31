/**
 * The 15m price chart (Lightweight Charts v5).
 *
 * Everything drawn here is SUPPLIED by the repository: candles, EMA20/EMA200
 * arrays, recovery levels and event markers. The component derives no
 * analytical state — no EMA crossing logic, no "is this a reclaim". If a
 * marker is missing, the backend did not send it.
 */

import { useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { ChartMarkerKind, SymbolSeries } from '@contracts/types'
import { INK, recoveryColor } from '@/design/state'
import { price as fmtPrice, utcFull, utcTime } from '@/design/format'
import { useI18n } from '@/i18n'

/* Marker presentation. The chart shows a number; the legend under it carries
   the label — that is what keeps eight markers legible in one window. */
const MARKER_INK: Record<ChartMarkerKind, string> = {
  FOMO_HIGH: '#E4EAF2',
  FLASH_CRASH: '#DB6660',
  WICK_LOW: '#8E4640',
  STRUCTURAL_LOW: '#B84F49',
  T25: recoveryColor(25),
  T50: recoveryColor(50),
  T80: recoveryColor(80),
  T100: recoveryColor(100),
  EMA200_TEST: '#D2AB4E',
  EMA200_RECLAIM: '#74ADDA',
  EMA200_REJECTED: '#DC8A55',
  FAILED_BOUNCE: '#DC8A55',
  NEW_HIGH: '#5FE2B0',
}

const MARKER_BELOW = new Set<ChartMarkerKind>([
  'WICK_LOW',
  'STRUCTURAL_LOW',
  'T25',
  'T50',
  'T80',
  'T100',
])

const LEVEL_STYLE: Record<
  string,
  { color: string; style: LineStyle; width: 1 | 2; title: string }
> = {
  FOMO_HIGH: { color: '#E4EAF2', style: LineStyle.Dashed, width: 1, title: 'FOMO HIGH · R100' },
  R80: { color: '#3EB88C', style: LineStyle.Dotted, width: 1, title: 'R80' },
  R50: { color: '#C99A3A', style: LineStyle.Dotted, width: 1, title: 'R50' },
  R25: { color: '#CE7A45', style: LineStyle.Dotted, width: 1, title: 'R25' },
  STRUCTURAL_LOW: { color: '#B84F49', style: LineStyle.Solid, width: 1, title: 'STRUCTURAL LOW' },
  WICK_LOW: { color: '#7A3733', style: LineStyle.Dashed, width: 1, title: 'WICK LOW' },
}

function candleTime(ms: number) {
  return `${utcFull(ms)} UTC`
}

export function PriceChart({ series }: { series: SymbolSeries }) {
  const { t } = useI18n()
  const [cursorTime, setCursorTime] = useState<number | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  // Data refreshes every closed bar; only a different instrument resets the zoom.
  const fittedSymbol = useRef<string | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0B0E12' },
        textColor: INK.dim,
        fontFamily: 'IBM Plex Mono, ui-monospace, monospace',
        fontSize: 11,
        attributionLogo: false,
        panes: { separatorColor: '#181D24', separatorHoverColor: '#232B35', enableResize: true },
      },
      grid: {
        vertLines: { color: '#101419' },
        horzLines: { color: '#12161C' },
      },
      rightPriceScale: {
        borderColor: '#232B35',
        scaleMargins: { top: 0.08, bottom: 0.08 },
      },
      localization: {
        timeFormatter: (time: Time) => typeof time === 'number' ? candleTime(time * 1000) : '',
      },
      timeScale: {
        visible: true,
        minimumHeight: 28,
        ticksVisible: true,
        tickMarkMaxCharacterLength: 6,
        fixLeftEdge: true,
        fixRightEdge: true,
        tickMarkFormatter: (time: Time, kind: TickMarkType) => {
          if (typeof time !== 'number') return null
          const ms = time * 1000
          return kind <= TickMarkType.DayOfMonth ? utcFull(ms).slice(5, 10) : utcTime(ms)
        },
        borderColor: '#232B35',
        timeVisible: true,
        secondsVisible: false,
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#3C4C5E', width: 1, style: LineStyle.Dotted, labelBackgroundColor: '#232B35' },
        horzLine: { color: '#3C4C5E', width: 1, style: LineStyle.Dotted, labelBackgroundColor: '#232B35' },
      },
      // A finger moving up or down scrolls the page; sideways pans the chart.
      handleScroll: { vertTouchDrag: false },
      handleScale: { axisPressedMouseMove: { time: true, price: false } },
    })
    chartRef.current = chart

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: '#2E9E77',
      downColor: '#B84F49',
      borderUpColor: '#2E9E77',
      borderDownColor: '#B84F49',
      wickUpColor: '#2A7C5E',
      wickDownColor: '#8E4640',
      priceLineVisible: true,
      priceLineColor: INK.amber,
      priceLineStyle: LineStyle.Dotted,
      priceLineWidth: 1,
      lastValueVisible: true,
      priceFormat: { type: 'price', precision: 6, minMove: 0.000001 },
    })

    const ema200 = chart.addSeries(LineSeries, {
      color: INK.ema200,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })
    const ema20 = chart.addSeries(LineSeries, {
      color: INK.ema20,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })

    const volume = chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false },
      1,
    )

    seriesRef.current = { candles, ema20, ema200, volume }

    // Keep price and volume proportional as the chart's container resizes.
    const [pricePane, volumePane] = chart.panes()
    pricePane.setStretchFactor(5)
    volumePane.setStretchFactor(1)

    chart.subscribeCrosshairMove(({ time, seriesData }) => {
      setCursorTime(typeof time === 'number' && seriesData.has(candles) ? time * 1000 : null)
    })

    return () => {
      chart.remove()
      fittedSymbol.current = null
      chartRef.current = null
      seriesRef.current = null
    }
  }, [])

  const seriesRef = useRef<{
    candles: ISeriesApi<'Candlestick'>
    ema20: ISeriesApi<'Line'>
    ema200: ISeriesApi<'Line'>
    volume: ISeriesApi<'Histogram'>
  } | null>(null)

  // ── data + overlays ───────────────────────────────────────────────
  useEffect(() => {
    const s = seriesRef.current
    const chart = chartRef.current
    if (!s || !chart) return

    const t = (ms: number) => (ms / 1000) as UTCTimestamp

    // Price precision follows the instrument, not a global default.
    const sample = series.candles[series.candles.length - 1]?.c ?? 1
    const decimals =
      sample >= 100 ? 2 : sample >= 10 ? 3 : sample >= 0.1 ? 4 : sample >= 0.01 ? 5 : sample >= 0.0001 ? 6 : 8
    s.candles.applyOptions({
      priceFormat: { type: 'price', precision: decimals, minMove: Number(`1e-${decimals}`) },
    })

    s.candles.setData(
      series.candles.map((c) => ({ time: t(c.t), open: c.o, high: c.h, low: c.l, close: c.c })),
    )
    s.ema20.setData(
      series.candles
        .map((c, i) => ({ time: t(c.t), value: series.ema20[i] }))
        .filter((p): p is { time: UTCTimestamp; value: number } => p.value !== null),
    )
    s.ema200.setData(
      series.candles
        .map((c, i) => ({ time: t(c.t), value: series.ema200[i] }))
        .filter((p): p is { time: UTCTimestamp; value: number } => p.value !== null),
    )
    s.volume.setData(
      series.candles.map((c) => ({
        time: t(c.t),
        value: c.v,
        color: c.c >= c.o ? 'rgba(35,96,72,0.85)' : 'rgba(110,50,46,0.85)',
      })),
    )

    // Recovery levels + structure lines, all repository-supplied.
    const lines = series.levels.map((lvl) => {
      const key =
        lvl.kind === 'RECOVERY' ? `R${lvl.pct}` : lvl.kind === 'FOMO_HIGH' ? 'FOMO_HIGH' : lvl.kind
      const style = LEVEL_STYLE[key] ?? {
        color: INK.faint,
        style: LineStyle.Dotted,
        width: 1 as const,
        title: key,
      }
      return s.candles.createPriceLine({
        price: lvl.price,
        color: style.color,
        lineWidth: style.width,
        lineStyle: style.style,
        lineVisible: true,
        axisLabelVisible: true,
        title: style.title,
        axisLabelColor: style.color,
        axisLabelTextColor: '#080A0D',
      })
    })

    const markers: SeriesMarker<UTCTimestamp>[] = series.markers.map((m, i) => ({
      time: t(m.t),
      position: MARKER_BELOW.has(m.kind) ? 'belowBar' : 'aboveBar',
      shape: 'circle',
      color: MARKER_INK[m.kind] ?? INK.dim,
      text: String(i + 1),
      size: 1,
    }))
    const markerApi = createSeriesMarkers(s.candles, markers)

    if (fittedSymbol.current !== series.symbol) {
      chart.timeScale().fitContent()
      fittedSymbol.current = series.symbol
    }

    return () => {
      // On unmount the chart effect already disposed every series. On a
      // snapshot refresh only the overlays are replaced.
      if (chartRef.current !== chart) return
      lines.forEach((l) => s.candles.removePriceLine(l))
      markerApi.detach()
    }
  }, [series])

  // Look up by open time so a rolling window or a missing candle cannot
  // associate the cursor with a different bar's OHLC or EMA values.
  const selected = cursorTime === null ? -1 : series.candles.findIndex(c => c.t === cursorTime)
  const index = selected < 0 ? series.candles.length - 1 : selected
  const bar = series.candles[index]
  return (
    <>
      {bar && (
        <div className="n flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule bg-panel px-2 py-1 text-[11px] text-ink-2">
          <span className="flex items-center gap-2 text-ink-hi">
            {series.symbol} <span className="iv on cursor-default compact:text-xs">{series.interval}</span>
          </span>
          <span className="whitespace-nowrap">
            {t('symbol.barOpen')}{' '}
            <time data-candle-time className="text-ink-hi" dateTime={new Date(bar.t).toISOString()}>{candleTime(bar.t)}</time>
          </span>
          <span className="flex flex-wrap gap-x-2">
            <span>O {fmtPrice(bar.o)}</span><span>H {fmtPrice(bar.h)}</span>
            <span>L {fmtPrice(bar.l)}</span><span>C {fmtPrice(bar.c)}</span>
          </span>
          <span className="flex flex-wrap gap-x-3">
            <span style={{ color: INK.ema20 }}>EMA20 {fmtPrice(series.ema20[index])}</span>
            <span style={{ color: INK.ema200 }}>EMA200 {fmtPrice(series.ema200[index])}</span>
          </span>
          <span className="ml-auto hidden gap-3 text-ink-3 compact:flex min-[1450px]:flex">
            {series.levels.length > 0 && <span className="hidden min-[1720px]:inline">{t('symbol.recoveryLevels')} 25 / 50 / 80 / 100</span>}
            {t('symbol.bars')} {series.candles.length}
          </span>
        </div>
      )}
      <div className="m-chart relative min-h-0 flex-1">
        <div
          ref={hostRef}
          role="img"
          aria-label={`${series.symbol} ${series.interval}: ${series.candles.length} bars, C ${fmtPrice(bar?.c)}, EMA20 ${fmtPrice(series.ema20[index])}, EMA200 ${fmtPrice(series.ema200[index])}`}
          className="absolute inset-0"
        />
      </div>
    </>
  )
}

/** Numbered legend under the chart — number → event, time, price. */
export function MarkerLegend({ series }: { series: SymbolSeries }) {
  return (
    <div className="m-strip flex h-14 shrink-0 items-center overflow-x-auto border-t border-rule px-2 compact:py-2">
      {series.markers.map((m, i) => {
        const ink = MARKER_INK[m.kind] ?? INK.dim
        return (
          <div
            key={m.kind + m.t}
            className="flex min-w-[132px] flex-1 items-start gap-[7px] border-l border-rule px-2"
          >
            <span
              className="n mt-[1px] shrink-0 px-1 py-[1.5px] text-[9.5px]"
              style={{ color: ink, border: `1px solid ${ink}` }}
            >
              {i + 1}
            </span>
            <div className="min-w-0">
              <div
                className="n truncate text-[9.5px] tracking-[0.04em]"
                style={{ color: ink }}
                title={m.label}
              >
                {m.label}
              </div>
              <time className="n mt-[3px] block whitespace-nowrap text-[9.5px] text-ink-3" dateTime={new Date(m.t).toISOString()} title={candleTime(m.t)}>
                {candleTime(m.t).slice(5)}
              </time>
              <div className="n mt-[2px] text-[9.5px] text-ink-2">{fmtPrice(m.price)}</div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
