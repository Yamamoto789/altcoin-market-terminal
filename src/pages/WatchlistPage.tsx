import { zhText } from '@/i18n/labels'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Panel } from '@/components/primitives'
import { SnapshotNotice } from '@/components/SnapshotNotice'
import { useEventVerdict } from '@/data/app-state'
import { presentationState, useEventScope, usePollingSnapshot, useRotation } from '@/data/hooks'
import { useWatchlist } from '@/data/watchlist'
import { useDataSource, useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, pct, price, signedPct } from '@/design/format'
import { STRUCTURE_BADGE } from '@/design/state'
import { rowProps, tabStop, useRemovalFocus } from '@/lib/focus'
import { symbolPath } from '@/lib/navigation'
import { enumLabel } from '@/i18n/display'

const FRESHNESS_BADGE = { FRESH: 'q-fresh', STALE: 'q-stale', PARTIAL: 'q-partial', MISSING: 'q-missing' } as const

export default function WatchlistPage() {
  const navigate = useNavigate()
  const repo = useRepository()
  const demo = useDataSource() === 'mock'
  const { locale, t } = useI18n()
  const { event, revision } = useEventScope(null)
  const verdict = useEventVerdict()
  const { symbols, ready, readError, locked, toggle } = useWatchlist()
  const { ref: listRef, removing } = useRemovalFocus<HTMLDivElement>(symbols.length)
  const tabbable = tabStop(symbols, null)
  const market = usePollingSnapshot(repo.getMarketSymbols ? () => repo.getMarketSymbols!() : undefined, 'watchlist-market', 60_000, Boolean(repo.getMarketSymbols))
  const structure = usePollingSnapshot(repo.getMarketStructure ? () => repo.getMarketStructure!() : undefined, 'watchlist-structure', 60_000, Boolean(repo.getMarketStructure))
  const rotation = useRotation(event ? { eventId: event.id, sortKey: 'rotationRank', sortDir: 'asc' } : null, revision)
  const rows = symbols.map((symbol) => ({
    symbol,
    market: market.data?.rows.find((row) => row.symbol === symbol) ?? null,
    structure: structure.data?.rows.find((row) => row.symbol === symbol) ?? null,
    recovery: rotation.data?.rows.find((row) => row.symbol === symbol) ?? null,
  }))
  const zh = locale !== 'en'
  const marketStale = Boolean(market.error || market.snapshot?.stale)
  const structureStale = Boolean(structure.error || structure.snapshot?.stale)
  const freshness = (row: (typeof rows)[number]) =>
    !row.market ? 'MISSING'
      : marketStale || (row.structure && (structureStale || row.structure.dataQuality.stale)) ? 'STALE'
        : row.market.dataQuality.missing.length ? 'PARTIAL' : 'FRESH'
  const allHeaders = zh
    ? ['移除',zhText(locale, '標的'),zhText(locale, '價格'),'24H',zhText(locale, '事件後反彈'),'百分位',zhText(locale, '市場結構'),zhText(locale, '資金費率'),'OI Δ 4h','交易所',zhText(locale, '時效'),zhText(locale, 'EMA 狀態')]
    : ['Remove','Symbol','Price','24H','Event Rec','Rec %ile','Market Structure','Funding','OI Δ 4h','Venue','Freshness','EMA State']

  const headers = demo ? allHeaders.slice(0, 6) : allHeaders
  return <AppShell
    module={zh ? zhText(locale, '自選清單') : 'Watchlist'}
    keys={rows.length ? [{ key: '↑ ↓', action: t('common.move') }, { key: '↵', action: t('symbol.detail') }] : []}
    status={[
      { key: zh ? zhText(locale, '當前市場') : 'Current market', value: demo ? t('shell.demo') : enumLabel(presentationState(market), locale) },
      { key: zh ? '事件' : 'Event', value: event?.id ?? t(verdict === 'NONE' ? 'shell.none' : verdict === 'PENDING' ? 'shell.pending' : 'shell.unknown') },
      { key: zh ? zhText(locale, '自選標的') : 'Watched', value: ready ? String(symbols.length) : DASH },
      { key: zh ? zhText(locale, '結構覆蓋') : 'Structure coverage', value: structure.data && ready ? `${rows.filter((row) => row.structure).length}/${rows.length}` : DASH },
    ]}
  >
    <SnapshotNotice title={zh ? zhText(locale, '部分自選標的資料無法更新') : 'Some watchlist data could not be refreshed'} results={[market, structure, rotation]} />
    <Panel title={zh ? zhText(locale, '自選清單') : 'Unified Watchlist'} note={demo ? t('shell.demoTitle') : zh ? zhText(locale, '持續顯示最新行情，事件發生後才會顯示相關數據') : 'Current market remains available; event fields populate only when an event exists'}>
      <div ref={listRef} tabIndex={-1} className="min-h-0 flex-1 overflow-auto">
        <table className="rt watchlist-table w-full">
          <colgroup>{[28,102,82,56,62,50,126,72,66,74,66,126].slice(0, headers.length).map((width, index) => <col key={index} className={index === 5 || index === 11 ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup>
          <thead><tr>{headers.map((label, index) => <th className={`${index === 5 || index === 11 ? 'drop-1280' : ''} ${[0,1,6].includes(index) ? 'l' : ''}`} key={label}>{index === 0 ? <span className="sr-only">{label}</span> : label}</th>)}</tr></thead>
          <tbody>{rows.map((row) => {
            const emaState = row.market?.ema20AboveEma200 == null ? DASH : row.market.ema20AboveEma200 ? 'EMA20 > EMA200' : 'EMA20 ≤ EMA200'
            return <tr key={row.symbol} {...rowProps({ tabbable: row.symbol === tabbable, activate: () => navigate(symbolPath(row.symbol, 'watchlist')) })}>
              <td><button type="button" className="btn" data-removes aria-disabled={locked(row.symbol)} aria-label={`${zh ? '移除' : 'Remove'} ${row.symbol}`} onClick={(event) => { event.stopPropagation(); if (locked(row.symbol)) return; removing(event.currentTarget); toggle(row.symbol) }}>×</button></td>
              <td className="n text-ink-hi">{row.symbol}</td><td className="n">{price(demo ? row.recovery?.lastPrice : row.market?.lastClose)}</td><td className="n">{signedPct(demo ? row.recovery?.change24hPct : row.market?.returnsPct.h24)}</td>
              <td className="n fence">{pct(row.recovery?.recovery.recoveryPct)}</td><td className="drop-1280 n">{row.recovery?.recovery.recoveryPercentile?.toFixed(1) ?? DASH}</td>
              {!demo && <>
              <td>{row.structure ? <Badge variant={STRUCTURE_BADGE[row.structure.state]}>{enumLabel(row.structure.state, locale)}</Badge> : DASH}</td>
              <td className="n">{row.structure?.funding.rate == null ? DASH : pct(row.structure.funding.rate * 100, 4)}</td><td className="n">{signedPct(row.structure?.openInterest.changePct)}</td>
              <td>BINANCE</td><td><Badge variant={FRESHNESS_BADGE[freshness(row)]}>{enumLabel(freshness(row), locale)}</Badge></td><td className="drop-1280">{emaState}</td>
              </>}
            </tr>
          })}{!ready ? <tr className="tall"><td colSpan={headers.length} className="wrap !py-8 text-center"><div className="inact-hd">{readError ? (zh ? zhText(locale, '無法讀取自選清單') : 'WATCHLIST UNREADABLE') : (zh ? zhText(locale, '正在讀取自選清單…') : 'LOADING WATCHLIST…')}</div></td></tr> : symbols.length === 0 ? <tr className="tall"><td colSpan={headers.length} className="wrap !py-8 text-center"><div className="inact-hd">{zh ? zhText(locale, '自選清單為空') : 'WATCHLIST EMPTY'}</div><div className="inact mt-2">{zh ? zhText(locale, '可從下方清單或幣種詳情頁加入自選。') : 'Add a current-market candidate, or watch a symbol from any symbol surface.'}</div></td></tr> : null}</tbody>
        </table>
        {ready && symbols.length === 0 ? <div className="border-t border-rule-2 px-4 pb-4"><div className="inact-hd py-3">{zh ? zhText(locale, '可加入自選的幣種') : 'CURRENT MARKET CANDIDATES'}</div>{(market.data?.rows ?? []).slice(0, 5).map((row) => <div className="flex h-8 items-center border-b border-rule compact:h-auto compact:py-1" key={row.symbol}><span className="n w-28 text-ink-hi">{row.symbol}</span><span className="n text-ink-3">{price(row.lastClose)}</span><button className="btn ml-auto" type="button" aria-disabled={locked(row.symbol)} aria-label={`${zh ? '加入' : 'Add'} ${row.symbol}`} onClick={() => toggle(row.symbol)}>+ {zh ? '加入' : 'Add'}</button></div>)}</div> : null}
      </div>
    </Panel>
  </AppShell>
}
