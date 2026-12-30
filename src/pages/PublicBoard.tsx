import { zhText } from '@/i18n/labels'
import { useMemo, useState, useSyncExternalStore } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAppData } from '@/data/app-state'
import { useRepository, useNow } from '@/data/repository'
import { useWatchlist } from '@/data/watchlist'
import { AppShell } from '@/components/shell/AppShell'
import { PriceChart } from '@/components/charts/PriceChart'
import { price, signedPct, notional, utcClock } from '@/design/format'
import { INK } from '@/design/state'
import { cn } from '@/lib/utils'
import { useI18n } from '@/i18n'
import { ema } from '../../server/domain/ema.ts'
import type { Candle } from '@contracts/types'

function ClosedChart({ symbol, bars }: { symbol: string; bars: Candle[] }) {
  const series = useMemo(() => {
    const prices = bars.map(b => b.c)
    return {
      symbol, interval: '15m' as const, candles: bars.slice(-150),
      ema20: ema(prices, 20).slice(-150), ema200: ema(prices, 200).slice(-150),
      levels: [], markers: [],
    }
  }, [bars, symbol])
  return <div className="min-h-[420px] flex-1 compact:min-h-[340px]"><PriceChart series={series} /></div>
}

const color = (n: number) => n > 0 ? INK.up : n < 0 ? INK.down : INK.dim

function ClosedMoves({ bars }: { bars?: Candle[] }) {
  const close = bars?.at(-1)?.c
  return <>{[1,4,24].map(n => {
    const prev = bars?.at(-1 - n)?.c
    const change = close && prev ? (close / prev - 1) * 100 : null
    return <td className="n" key={n} style={{ color: color(change ?? 0) }}>{signedPct(change, 2)}</td>
  })}</>
}

export default function PublicBoard({ view }: { view: 'rotation' | 'map' | 'symbol' | 'watchlist' }) {
  const { t, locale } = useI18n()
  const zh = locale !== 'en'
  const { symbol = '' } = useParams()
  const { health, state } = useAppData()
  const repo = useRepository()
  const tape = repo.tape!
  const { quotes } = useSyncExternalStore(tape.subscribe, tape.read)
  const now = useNow()
  const list = useWatchlist()
  const [sort, setSort] = useState<'volume' | 'change'>('volume')
  const [filter, setFilter] = useState('')
  const rows = [...quotes.values()].filter(q => view === 'watchlist' ? list.has(q.symbol) :
    !['BTCUSDT','ETHUSDT'].includes(q.symbol) && q.symbol.includes(filter.trim().toUpperCase()))
    .sort((a,b) => b[sort] - a[sort])
  const selected = quotes.get(symbol)
  const bars = repo.candles?.(symbol)
  const title = { rotation: t('shell.rotation'), map: t('shell.marketMap'), watchlist: t('shell.watchlist'), symbol }[view]
  const pending = state === 'INITIALIZING' ? (zh ? zhText(locale, '正在載入 Binance 行情…') : 'Loading Binance…') :
    state === 'ERROR' ? (zh ? zhText(locale, '行情無法更新') : 'Market data unavailable') : (zh ? zhText(locale, '目前追蹤的幣種中沒有符合條件的項目') : 'No matching symbols in this sample')
  const toggle = (s: string) => <button type="button" className="btn" disabled={list.locked(s)} onClick={() => list.toggle(s)}
    aria-label={(list.has(s) ? (zh ? '移除 ' : 'Remove ') : (zh ? '加入 ' : 'Add ')) + s}>{list.has(s) ? '★' : '☆'}</button>
  const fresh = (at: number) => now - at <= 30_000
  return <AppShell module={title} status={[
    { key: 'Binance', value: 'USDT-M' },
    { key: zh ? zhText(locale, '收盤') : 'Closed', value: health?.computedAt ? utcClock(health.computedAt) : '—' },
  ]} keys={[]}>
    <div className="m-wrap flex h-16 shrink-0 items-center gap-4 border-b border-rule-2 bg-panel px-5 compact:gap-x-3 compact:px-3">
      <h2 className="m-hide text-base font-semibold text-ink-hi">{title}</h2>
      {view === 'symbol' ? <>
        {selected && fresh(selected.at) && <strong className="n text-base" style={{ color: color(selected.change) }}>{price(selected.price)} · {signedPct(selected.change, 2)} 24h</strong>}
        {selected && <span className="contents compact:ml-auto compact:block">{toggle(symbol)}</span>}
        <span className="n ml-auto text-xs text-ink-2 compact:order-1 compact:ml-0 compact:grow compact:basis-[200px]">15m · {zh ? zhText(locale, '已收盤') : 'Closed'} · <span style={{ color: INK.ema20 }}>EMA20</span> · EMA200</span>
        <Link className="btn compact:order-1" to="/rotation">← {t('shell.rotation')}</Link>
      </> : <>
        <span className="text-xs text-ink-2 compact:order-1 compact:basis-full">{zh ? zhText(locale, '最新成交價與 24 小時漲跌幅 · 15m／1h／6h 依收盤價計算') : 'Last trade and rolling 24h · 15m / 1h / 6h use closed bars'}</span>
        <div className="ml-auto flex items-center gap-2 compact:w-full">
          {view !== 'watchlist' && <input type="search" enterKeyHint="search" autoCapitalize="characters" autoCorrect="off" spellCheck={false} className="n border border-rule-2 bg-bg px-3 py-1.5 text-xs compact:min-w-0 compact:flex-1 compact:font-sans" aria-label={zh ? zhText(locale, '搜尋幣種') : 'Search symbols'} placeholder={zh ? zhText(locale, '搜尋幣種') : 'Search symbols'} value={filter} onChange={e => setFilter(e.target.value)} />}
          <button type="button" aria-pressed={sort === 'volume'} className={cn('btn compact:shrink-0', view === 'watchlist' && 'compact:flex-1', sort === 'volume' && 'pri')} onClick={() => setSort('volume')}>{zh ? zhText(locale, '成交額') : 'Volume'} ↓</button>
          <button type="button" aria-pressed={sort === 'change'} className={cn('btn compact:shrink-0', view === 'watchlist' && 'compact:flex-1', sort === 'change' && 'pri')} onClick={() => setSort('change')}>{zh ? zhText(locale, '漲跌幅') : 'Change'} ↓</button>
        </div>
      </>}
    </div>
    {view === 'symbol' ? bars ? <ClosedChart key={symbol} symbol={symbol} bars={bars} /> : <p className="p-8">{pending}</p> :
      !rows.length ? <p className="p-8">{pending}</p> :
      view === 'map' ? <div className="grid flex-1 grid-cols-8 gap-1 p-2 compact:flex-none compact:grid-cols-[repeat(auto-fill,minmax(104px,1fr))]">
        {rows.map(q => <Link key={q.symbol} to={'/symbol/' + q.symbol} className="n flex min-h-24 flex-col justify-center gap-1 border px-3 hover:brightness-125"
          style={{ backgroundColor: fresh(q.at) ? color(q.change) + Math.round(22 + Math.min(110, Math.abs(q.change)*7)).toString(16) : INK.rule, borderColor: INK.rule2 }}>
          <strong className="text-sm text-ink-hi">{q.symbol.slice(0,-4)}</strong>
          <span className="text-base text-ink-hi">{fresh(q.at) ? signedPct(q.change, 2) : '—'}</span>
          <span className="text-xs text-ink">{fresh(q.at) ? price(q.price) : '—'}</span>
        </Link>)}
      </div> : <div className="min-h-0 overflow-auto compact:min-h-[280px]">
        <table className="rt board-table m-pin m-pin-end w-full"><thead><tr>
          <th className="l">{zh ? zhText(locale, '標的') : 'Symbol'}</th><th>{zh ? zhText(locale, '最新成交價') : 'Last price'}</th><th>24h %</th>
          <th>15m %</th><th>1h %</th><th>6h %</th><th>24h USDT</th><th>{zh ? zhText(locale, '報價時間') : 'Ticker'}</th><th><span className="compact:sr-only">{t('shell.watchlist')}</span><span className="hidden compact:inline" aria-hidden="true">★</span></th>
        </tr></thead><tbody>{rows.map(q => <tr key={q.symbol}>
          <td className="l"><Link className="n text-ink-hi hover:underline compact:flex compact:h-full compact:items-center" to={'/symbol/' + q.symbol}>{q.symbol.slice(0,-4)}<span className="m-hide">{q.symbol.slice(-4)} ↗</span></Link></td>
          <td className="n">{fresh(q.at) ? price(q.price) : '—'}</td>
          <td className="n" style={{ color: fresh(q.at) ? color(q.change) : INK.dim }}>{fresh(q.at) ? signedPct(q.change, 2) : '—'}</td>
          <ClosedMoves bars={repo.candles?.(q.symbol)} />
          <td className="n">{fresh(q.at) ? notional(q.volume) : '—'}</td><td className="n">{utcClock(q.at)}</td>
          <td>{toggle(q.symbol)}</td>
        </tr>)}</tbody></table>
      </div>}
  </AppShell>
}
