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
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type SeriesMarker,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { ChartMarkerKind, SymbolSeries } from '@contracts/types'
import { INK, recoveryColor } from '@/design/state'
import { price as fmtPrice } from '@/design/format'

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

export interface CrosshairBar {
  o: number
  h: number
  l: number
  c: number
  ema20: number | null
  ema200: number | null
}

export function PriceChart({
  series,
  height,
  onCrosshair,
}: {
  series: SymbolSeries
  height?: number
  onCrosshair?: (bar: CrosshairBar | null) => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  // Data refreshes every closed bar; only a different instrument resets the zoom.
  const fittedSymbol = useRef<string | null>(null)
  const crosshairRef = useRef(onCrosshair)
  useEffect(() => {
    crosshairRef.current = onCrosshair
  })

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: '#0B0E12' },
        textColor: INK.faint,
        fontFamily: 'IBM Plex Mono, ui-monospace, monospace',
        fontSize: 10,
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
      timeScale: {
        borderColor: '#232B35',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 4,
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

    const panes = chart.panes()
    if (panes[1]) panes[1].setHeight(Math.max(56, Math.round((host.clientHeight || (height ?? 0)) * 0.16)))

    chart.subscribeCrosshairMove((param) => {
      const cb = crosshairRef.current
      if (!cb) return
      if (!param.time || !param.seriesData.size) {
        cb(null)
        return
      }
      const bar = param.seriesData.get(candles) as
        | { open: number; high: number; low: number; close: number }
        | undefined
      if (!bar) {
        cb(null)
        return
      }
      const l20 = param.seriesData.get(ema20) as { value: number } | undefined
      const l200 = param.seriesData.get(ema200) as { value: number } | undefined
      cb({
        o: bar.open,
        h: bar.high,
        l: bar.low,
        c: bar.close,
        ema20: l20?.value ?? null,
        ema200: l200?.value ?? null,
      })
    })

    return () => {
      chart.remove()
      fittedSymbol.current = null
      chartRef.current = null
      seriesRef.current = null
    }
    // Height only sizes the volume pane on creation; resizing is handled by autoSize.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const last = series.candles.at(-1)
  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={`${series.symbol} ${series.interval}: ${series.candles.length} bars, C ${fmtPrice(last?.c)}, EMA20 ${fmtPrice(series.ema20.at(-1))}, EMA200 ${fmtPrice(series.ema200.at(-1))}`}
      className="h-full w-full"
      style={{ height }}
    />
  )
}

/** Numbered legend under the chart — number → event, time, price. */
export function MarkerLegend({ series }: { series: SymbolSeries }) {
  return (
    <div className="m-strip flex h-14 shrink-0 items-center overflow-hidden border-t border-rule px-2 compact:py-2">
      {series.markers.map((m, i) => {
        const ink = MARKER_INK[m.kind] ?? INK.dim
        return (
          <div
            key={m.kind + m.t}
            className="flex min-w-0 flex-1 items-start gap-[7px] border-l border-rule px-2"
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
              <div className="n mt-[3px] text-[9.5px] text-ink-3">{utcMarkerTime(m.t)}</div>
              <div className="n mt-[2px] text-[9.5px] text-ink-2">{fmtPrice(m.price)}</div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function utcMarkerTime(ts: number) {
  const d = new Date(ts)
  const p = (v: number) => (v < 10 ? '0' : '') + v
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`
}

/** OHLC + EMA readout for the chart header; follows the crosshair. */
export function useCrosshairReadout(series: SymbolSeries) {
  const last = series.candles[series.candles.length - 1]
  const lastIdx = series.candles.length - 1
  const fallback: CrosshairBar = {
    o: last?.o ?? 0,
    h: last?.h ?? 0,
    l: last?.l ?? 0,
    c: last?.c ?? 0,
    ema20: series.ema20[lastIdx] ?? null,
    ema200: series.ema200[lastIdx] ?? null,
  }
  const [bar, setBar] = useState<CrosshairBar | null>(null)
  return { bar: bar ?? fallback, setBar }
}
