import { AppShell } from '@/components/shell/AppShell'
import { Badge, ErrorBanner, Label, Panel } from '@/components/primitives'
import { usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, utcTime } from '@/design/format'

const CAPS = ['INSTRUMENTS','TICKER','TOP_OF_BOOK','FUNDING','OPEN_INTEREST','MARK_PRICE','INDEX_PRICE','DEPTH','HEALTH']

export default function VenueHealthPage() {
  const repo = useRepository()
  const { locale } = useI18n()
  const { symbols } = useWatchlist()
  const status = usePollingSnapshot(repo.getVenueStatus ? () => repo.getVenueStatus!() : undefined, 'venue-status', 10_000)
  const quality = usePollingSnapshot(repo.getDataQuality ? () => repo.getDataQuality!() : undefined, 'data-quality', 10_000)
  const venues = status.data ?? []
  const zh = locale === 'zh-TW'

  return <AppShell module={zh ? '交易所狀態' : 'Venue Health'} watchCount={symbols.length} keys={[]} status={[
    { key: zh ? '已配置' : 'Configured', value: String(quality.data?.coverage.venuesConfigured ?? venues.length) },
    { key: zh ? '已連線' : 'Connected', value: String(quality.data?.coverage.venuesConnected ?? venues.filter((venue) => venue.health.state === 'CONNECTED').length) },
    { key: zh ? '資料品質' : 'Data quality', value: quality.data?.status ?? DASH },
    { key: zh ? '最近計算' : 'Last calc', value: quality.snapshot ? `${utcTime(quality.snapshot.computedAt)} UTC` : DASH },
  ]}>
    {status.error || quality.error ? <ErrorBanner title={zh ? '交易所狀態無法使用' : 'Venue health unavailable'} detail={status.error?.message ?? quality.error?.message} /> : null}
    <div className="grid h-[108px] shrink-0 grid-cols-4 border-b border-rule-2 bg-panel">{venues.map((venue) => <div className="border-r border-rule p-4 last:border-r-0" key={venue.venue}><div className="flex items-center justify-between"><span className="n text-[13px] text-ink-hi">{venue.venue}</span><Badge variant={venue.health.state === 'CONNECTED' ? 'b-up' : 'b-warn'}>{venue.health.state}</Badge></div><div className="mt-3 grid grid-cols-3 gap-2 text-[9.5px]"><div><Label>{zh ? '已發現' : 'Discovered'}</Label><div className="n mt-1">{venue.instrumentsDiscovered}</div></div><div><Label>{zh ? '追蹤' : 'Tracked'}</Label><div className="n mt-1">{venue.instrumentsTracked}</div></div><div><Label>{zh ? '失敗' : 'Fails'}</Label><div className="n mt-1">{venue.failureCount}</div></div></div></div>)}</div>
    <div className="flex min-h-0 flex-1">
      <Panel title={zh ? '能力矩陣' : 'Capability Matrix'} note={zh ? '不支援與缺失是明確狀態' : 'Unsupported and missing are explicit states'} className="min-w-0 flex-1 border-r border-rule-2"><div className="min-h-0 flex-1 overflow-auto"><table className="w-full border-collapse"><thead><tr><th>{zh ? '能力' : 'Capability'}</th>{['BINANCE','OKX','BYBIT','HYPERLIQUID'].map((venue) => <th key={venue}>{venue}</th>)}</tr></thead><tbody>{CAPS.map((capability) => <tr key={capability}><td className="n text-ink-hi">{capability}</td>{['BINANCE','OKX','BYBIT','HYPERLIQUID'].map((venue) => { const row = quality.data?.venues.find((item) => item.venue === venue); const supported = row?.capabilities[capability]; return <td key={venue}><Badge variant={supported === 'SUPPORTED' ? 'b-up' : 'b-none'}>{supported ?? 'MISSING'}</Badge></td> })}</tr>)}</tbody></table></div></Panel>
      <aside className="flex w-[420px] shrink-0 flex-col overflow-auto bg-panel"><div className="ph"><span className="pt">{zh ? '資料品質覆蓋' : 'Data Quality Coverage'}</span></div>{Object.entries(quality.data?.coverage ?? {}).map(([key, value]) => <div className="mr border-b border-rule" key={key}><span className="mk">{key}</span><span className="mv">{String(value)}</span></div>)}<div className="ph"><span className="pt">{zh ? '歷史覆蓋限制' : 'Historical Coverage Limits'}</span></div><div className="p-3 text-[9.5px] leading-relaxed text-ink-3">{quality.data ? JSON.stringify(quality.data.historicalCoverage, null, 2) : DASH}</div></aside>
    </div>
  </AppShell>
}
