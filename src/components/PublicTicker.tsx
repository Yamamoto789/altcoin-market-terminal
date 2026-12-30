import { zhText } from '@/i18n/labels'
import { useSyncExternalStore } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useRepository, useNow } from '@/data/repository'
import { useAppData } from '@/data/app-state'
import { price, signedPct, utcClock } from '@/design/format'
import { INK } from '@/design/state'
import { useI18n } from '@/i18n'

export function PublicTicker() {
  const tape = useRepository().tape!
  const { quotes, streamAt, restAt, error } = useSyncExternalStore(tape.subscribe, tape.read)
  const { health, state } = useAppData()
  const { symbol } = useParams()
  const { locale } = useI18n()
  const zh = locale !== 'en'
  const now = useNow()
  const at = Math.max(streamAt, restAt)
  const ws = now - streamAt < 12_000
  const stale = now - at > 30_000
  const status = ws ? 'WS' : !stale ? 'REST' : at ? (zh ? zhText(locale, '報價已過期') : 'STALE') :
    state === 'ERROR' ? (zh ? zhText(locale, '無法連線') : 'OFFLINE') : (zh ? zhText(locale, '連線中') : 'CONNECTING')
  const symbols = new Set([symbol, 'BTCUSDT', 'ETHUSDT', ...quotes.keys()])
  return <div data-tape={status} role="status" className="ticker n flex h-10 shrink-0 items-center gap-5 overflow-hidden border-b border-rule-2 bg-panel px-3 text-[11px] whitespace-nowrap">
    <strong className="m-hide" style={{ color: stale ? INK.amber : INK.up }}>● USDT-M · {status} {at ? utcClock(at) : ''}</strong>
    <strong className="hidden shrink-0 compact:block" style={{ color: stale ? INK.amber : INK.up }}>● {status}</strong>
    {[...symbols].filter(s => s && quotes.has(s)).slice(0, 4).map(s => {
      const q = quotes.get(s!)!
      const old = now - q.at > 30_000
      return <Link key={q.symbol} to={'/symbol/' + q.symbol} className="hover:underline">
        {q.symbol.slice(0,-4)} <span data-price={q.symbol}>{old ? '—' : price(q.price)}</span>{' '}
        {!old && <span style={{ color: q.change >= 0 ? INK.up : INK.down }}>{signedPct(q.change, 2)}</span>}
      </Link>
    })}
    <span className="ml-auto text-ink-2 compact:shrink-0">{zh ? zhText(locale, '成交額前') : 'Top'} {health?.universe.discovered ?? '≤48'} · {zh ? zhText(locale, '已收盤') : 'Closed'} 15m {health?.computedAt ? utcClock(health.computedAt) : '—'}</span>
    {error && stale && <span className="text-ink-2 compact:shrink-0">{error}</span>}
    <a className="underline" href="https://github.com/Yamamoto789/altcoin-market-terminal" target="_blank" rel="noreferrer">GitHub ↗</a>
  </div>
}
