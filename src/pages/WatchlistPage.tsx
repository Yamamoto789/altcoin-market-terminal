import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, EmptyState, Panel } from '@/components/primitives'
import { useActiveEvent, usePollingSnapshot, useRotation, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, pct, price, signedPct } from '@/design/format'
import { enumLabel } from '@/i18n/display'

export default function WatchlistPage() {
  const navigate = useNavigate()
  const repo = useRepository()
  const { locale } = useI18n()
  const { data: event } = useActiveEvent()
  const { symbols, toggle } = useWatchlist()
  const market = usePollingSnapshot(repo.getMarketSymbols ? () => repo.getMarketSymbols!() : undefined, 'watchlist-market', 60_000)
  const structure = usePollingSnapshot(repo.getMarketStructure ? () => repo.getMarketStructure!() : undefined, 'watchlist-structure', 60_000)
  const { data: rotation } = useRotation(event ? { eventId: event.id, sortKey: 'rotationRank', sortDir: 'asc' } : null)
  const rows = symbols.map((symbol) => ({
    symbol,
    market: market.data?.rows.find((row) => row.symbol === symbol) ?? null,
    structure: structure.data?.rows.find((row) => row.symbol === symbol) ?? null,
    recovery: rotation?.rows.find((row) => row.symbol === symbol) ?? null,
  }))
  const zh = locale === 'zh-TW'
  const headers = zh
    ? ['移除','標的','價格','24H','事件恢復','百分位','市場結構','資金費率','OI Δ 4h','交易所','新鮮度','EMA 狀態']
    : ['Remove','Symbol','Price','24H','Event Recovery','Percentile','Market Structure','Funding','OI Δ 4h','Venue','Freshness','EMA State']

  return <AppShell
    module={zh ? '自選清單' : 'Watchlist'}
    watchCount={symbols.length}
    keys={[{ key: '↵', action: zh ? '詳情' : 'Detail' }, { key: 'W', action: zh ? '移除' : 'Remove' }]}
    status={[
      { key: zh ? '當前市場' : 'Current market', value: market.data ? 'AVAILABLE' : 'LOADING' },
      { key: zh ? '事件' : 'Event', value: event?.id ?? 'NONE' },
      { key: zh ? '自選標的' : 'Watched', value: String(symbols.length) },
      { key: zh ? '結構覆蓋' : 'Structure coverage', value: `${rows.filter((row) => row.structure).length}/${rows.length}` },
    ]}
  >
    <Panel title={zh ? '統一自選清單' : 'Unified Watchlist'} note={zh ? '當前市場永遠顯示；事件欄位只在事件存在時顯示數值' : 'Current market remains available; event fields populate only when an event exists'}>
      {symbols.length === 0 ? <div className="flex min-h-0 flex-1 flex-col">
        <EmptyState icon="watch" title={zh ? '自選清單為空' : 'Nothing on the watchlist'} body={zh ? '從當前市場候選加入，或在任何標的頁加入自選。' : 'Add a current-market candidate, or watch a symbol from any symbol surface.'}/>
        <div className="px-4 pb-4">{(market.data?.rows ?? []).slice(0, 5).map((row) => <div className="flex h-8 items-center border-b border-rule" key={row.symbol}><span className="n w-28 text-ink-hi">{row.symbol}</span><span className="n text-ink-3">{price(row.lastClose)}</span><button className="btn ml-auto" type="button" onClick={() => toggle(row.symbol)}>+ {zh ? '加入' : 'Add'}</button></div>)}</div>
      </div> : <div className="min-h-0 flex-1 overflow-auto">
        <table className="min-w-[1100px] w-full border-collapse">
          <thead><tr>{headers.map((label) => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{rows.map((row) => {
            const emaState = row.market?.ema20AboveEma200 == null ? DASH : row.market.ema20AboveEma200 ? 'EMA20 > EMA200' : 'EMA20 ≤ EMA200'
            return <tr className="cursor-pointer" key={row.symbol} onClick={() => navigate(`/symbol/${row.symbol}?from=watchlist`)}>
              <td><button type="button" className="btn" onClick={(event) => { event.stopPropagation(); toggle(row.symbol) }}>×</button></td>
              <td className="n text-ink-hi">{row.symbol}</td><td className="n">{price(row.market?.lastClose)}</td><td className="n">{signedPct(row.market?.returnsPct.h24)}</td>
              <td className="n">{pct(row.recovery?.recovery.recoveryPct)}</td><td className="n">{row.recovery?.recovery.recoveryPercentile?.toFixed(1) ?? DASH}</td>
              <td>{row.structure ? <span className={`ms-${row.structure.state.toLowerCase().replace('_', '-')}`}>{enumLabel(row.structure.state, locale)}</span> : DASH}</td>
              <td className="n">{row.structure?.funding.rate == null ? DASH : pct(row.structure.funding.rate * 100, 4)}</td><td className="n">{signedPct(row.structure?.openInterest.changePct)}</td>
              <td>BINANCE</td><td><Badge variant={row.structure?.dataQuality.stale || row.market?.dataQuality.missing.length ? 'b-warn' : 'b-up'}>{enumLabel(row.structure?.dataQuality.stale ? 'STALE' : row.market ? 'FRESH' : 'MISSING', locale)}</Badge></td><td>{emaState}</td>
            </tr>
          })}</tbody>
        </table>
      </div>}
    </Panel>
  </AppShell>
}
