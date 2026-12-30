import { useState } from 'react'
import { OrderPanel, ReplayPanel } from '@/components/BookHistory'
import { VenueBookPanel } from '@/components/VenueBookPanel'
import { zhText } from '@/i18n/labels'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Panel } from '@/components/primitives'
import { SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { compactStamp, DASH, snapshotStamp, utcDateTime } from '@/design/format'
import { scrollRegion } from '@/lib/focus'
import type { VenueId } from '@/data/terminal-types'

const VENUES: VenueId[] = ['BINANCE', 'OKX', 'BYBIT', 'HYPERLIQUID']
const CAPS = ['INSTRUMENTS','TICKER','TOP_OF_BOOK','FUNDING','OPEN_INTEREST','MARK_PRICE','INDEX_PRICE','DEPTH','HEALTH']
const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
const stamp = snapshotStamp
const age = (value: number | null | undefined, now: number) => value == null ? DASH : `${Math.max(0, (now - value) / 1_000).toFixed(1)}s`
const originDisplay = (value: unknown) => {
  const text = String(value ?? '')
  try { const parsed = new URL(text); return { host: parsed.host, title: parsed.origin } } catch { const clean = text.split(/[?#]/)[0].replace(/^https?:\/\//, '').replace(/^.*@/, ''); return { host: clean.split('/')[0] || DASH, title: clean || DASH } }
}
const coverageLabel: Record<string, string> = {
  binanceLiquidations: 'Binance Liquidations', venueTopOfBook: 'Venue Top of Book', venueRestSnapshots: 'Venue REST Snapshots',
  historicalAvailable: 'Historical available', liveCoverageFrom: 'Live coverage from', retained: 'Retained', historicalCoverageFrom: 'Historical coverage from',
}
const coverageLabelZh: Record<string, string> = {
  binanceLiquidations: 'Binance 清算', venueTopOfBook: '交易所最佳買賣價', venueRestSnapshots: '交易所 REST 快照',
  historicalAvailable: '可查歷史資料', liveCoverageFrom: '開始接收即時行情', retained: '已保留', historicalCoverageFrom: '最早可查時間',
}
const venueForOrigin = (origin: unknown): VenueId | null => {
  const text = String(origin ?? '').toLowerCase()
  if (text.includes('binance')) return 'BINANCE'
  if (text.includes('okx')) return 'OKX'
  if (text.includes('bybit')) return 'BYBIT'
  if (text.includes('hyperliquid')) return 'HYPERLIQUID'
  return null
}

export default function VenueHealthPage() {
  const repo = useRepository()
  const [tab, setTab] = useState(0)
  const { locale } = useI18n()
  const status = usePollingSnapshot(repo.getVenueStatus ? () => repo.getVenueStatus!() : undefined, 'venue-status', 10_000)
  const quality = usePollingSnapshot(repo.getDataQuality ? () => repo.getDataQuality!() : undefined, 'data-quality', 10_000)
  const operations = usePollingSnapshot(repo.getOperations ? () => repo.getOperations!() : undefined, 'venue-operations', 10_000)
  const venues = status.data ?? []
  const requests = Array.isArray(operations.data?.requests) ? operations.data.requests.map(asRecord) : []
  const now = quality.data?.computedAt ?? status.snapshot?.computedAt ?? operations.data?.computedAt ?? 0
  const zh = locale !== 'en'
  const historyLabels = zh ? Object.fromEntries(Object.entries(coverageLabelZh).map(([k, v]) => [k, zhText(locale, v)])) : coverageLabel
  const historicalRows = Object.entries(quality.data?.historicalCoverage ?? {}).flatMap(([section, value]) =>
    Object.entries(asRecord(value)).map(([field, fieldValue]) => ({
      label: `${historyLabels[section] ?? section} · ${historyLabels[field] ?? field}`,
      value: typeof fieldValue === 'number' && field.toLowerCase().includes('from') ? `${utcDateTime(fieldValue)} UTC` : typeof fieldValue === 'boolean' ? (fieldValue ? 'YES' : 'NO') : fieldValue == null ? 'UNKNOWN' : String(fieldValue),
    })),
  )

  return <AppShell module={zh ? zhText(locale, '交易所狀態') : 'Venue Health'} keys={[]} status={[
    { key: zh ? zhText(locale, '已設定') : 'Configured', value: String(quality.data?.coverage.venuesConfigured ?? (status.data ? venues.length : DASH)) },
    { key: zh ? zhText(locale, '已連線') : 'Connected', value: String(quality.data?.coverage.venuesConnected ?? (status.data ? venues.filter((venue) => venue.health.state === 'CONNECTED').length : DASH)) },
    { key: zh ? zhText(locale, '資料品質') : 'Data quality', value: quality.data?.status ?? DASH },
    { key: zh ? zhText(locale, '上次計算') : 'Last calc', value: snapshotStamp(quality.snapshot?.computedAt) },
  ]}>
    <SnapshotNotice title={zh ? zhText(locale, '部分交易所狀態無法更新') : 'Some venue health data could not be refreshed'} results={[status, quality, operations]} />

    {repo.getVenueBook && <div className="flex shrink-0 flex-wrap gap-x-4 border-b border-rule-2 bg-panel px-4 text-[11px]">
      {[zh ? zhText(locale, '連線狀態') : 'Connections', locale === 'zh-TW' ? 'L2 訂單簿' : zh ? 'L2 订单簿' : 'L2 Order Book',
        zh ? 'L2 回放' : 'L2 Replay',
        locale === 'zh-TW' ? 'L3 逐筆委託' : zh ? 'L3 逐笔委托' : 'L3 Orders', zh ? 'L3 回放' : 'L3 Replay'].map((label, i) =>
        <button key={label} aria-pressed={tab === i} className="cursor-pointer border-b-2 border-transparent py-2 text-ink-3 aria-pressed:border-current aria-pressed:text-ink-hi"
          onClick={() => setTab(i)}>{label}</button>)}
    </div>}
    {tab === 4 ? <ReplayPanel key="L3" level="L3" /> : tab === 3 ? <OrderPanel /> : tab === 2 ? <ReplayPanel key="L2" level="L2" /> : tab === 1 ? <VenueBookPanel /> : <>
    <div className="grid shrink-0 grid-cols-4 border-b border-rule-2 bg-panel">{VENUES.map((venueId) => {
      const venue = venues.find((item) => item.venue === venueId)
      const q = quality.data?.venues.find((item) => item.venue === venueId)
      const originRows = requests.filter((request) => venueForOrigin(request.origin) === venueId)
      const circuit = originRows.length ? [...new Set(originRows.map((request) => String(request.circuit ?? 'UNKNOWN')))].join(' / ') : 'UNKNOWN'
      const rest = venue?.restLastSuccessfulAt != null ? venue.health.error ? 'DEGRADED' : 'OK' : 'UNKNOWN'
      const ws = venue?.streamLastMessageAt != null ? venue.health.state : venue?.health.state === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'UNKNOWN'
      return <div className="border-r border-rule p-3 last:border-r-0" key={venueId}>
        <div className="flex items-center justify-between"><span className="n text-[13px] text-ink-hi">{venueId}</span><Badge variant={venue?.health.state === 'CONNECTED' ? 'b-rot' : venue?.health.state === 'UNSUPPORTED' ? 'q-unsup' : 'b-warn'}>{venue?.health.state ?? 'UNKNOWN'}</Badge></div>
        <div className="mt-2">{[
          [zh ? zhText(locale, 'REST 狀態') : 'REST health', rest], [zh ? zhText(locale, 'WebSocket 狀態') : 'WebSocket health', ws],
          [zh ? '最近成功更新' : 'Last successful update', stamp(venue?.health.lastSuccessfulAt)], [zh ? zhText(locale, '距上次報價') : 'Quote age', age(venue?.streamLastMessageAt ?? venue?.restLastSuccessfulAt, now)],
          [zh ? zhText(locale, '請求失敗') : 'Request failures', String(venue?.failureCount ?? q?.failureCount ?? 'UNKNOWN')], [zh ? zhText(locale, '熔斷狀態') : 'Circuit state', circuit],
          [zh ? zhText(locale, '已發現 / 追蹤') : 'Discovered / tracked', venue ? `${venue.instrumentsDiscovered} / ${venue.instrumentsTracked}` : 'UNKNOWN'], [zh ? zhText(locale, '支援項目') : 'Capabilities', q ? `${Object.values(q.capabilities).filter((value) => value === 'SUPPORTED').length} / ${CAPS.length}` : 'UNKNOWN'],
        ].map(([key, value]) => <div className="mr border-b border-[#0F1318] !px-0" key={key}><span className="mk">{key}</span><span className="mv text-[9.5px]">{value}</span></div>)}</div>
      </div>
    })}</div>

    <div className="grid shrink-0 grid-cols-[360px_1fr] border-b border-rule-2">
      <Panel title={zh ? zhText(locale, '備援順序') : 'Degradation Ladder'} note={zh ? zhText(locale, '顏色與文字均顯示目前狀態') : 'word and colour both carry state'} className="border-r border-rule-2">
        {(['CONNECTED','DEGRADED','STALE','DISCONNECTED','UNSUPPORTED'] as const).map((state) => {
          const members = venues.filter((venue) => venue.health.state === state).map((venue) => venue.venue).join(' · ') || DASH
          return <div className="mr border-b border-rule" key={state}><Badge variant={state === 'CONNECTED' ? 'b-rot' : state === 'UNSUPPORTED' ? 'q-unsup' : state === 'STALE' ? 'q-stale' : 'b-warn'}>{state}</Badge><span className="mv text-[9.5px]">{members}</span></div>
        })}
      </Panel>
      <Panel title={zh ? zhText(locale, '各市場支援項目') : 'Market-Type Capability Matrix'} note={zh ? zhText(locale, '未提供市場類型時顯示「未知」') : 'UNKNOWN where the endpoint does not publish market-type support'}>
        <table className="rt w-full"><thead><tr><th className="l">{zh ? zhText(locale, '市場類型') : 'Market Type'}</th>{VENUES.map((venue) => <th key={venue}>{venue}</th>)}</tr></thead><tbody>{['SPOT','PERPETUAL','FUTURE'].map((marketType) => <tr key={marketType}><td className="l n text-ink-hi">{marketType}</td>{VENUES.map((venue) => <td key={venue}><Badge variant="b-none">UNKNOWN</Badge></td>)}</tr>)}</tbody></table>
      </Panel>
    </div>

    <div className="flex min-h-0 flex-1">
      <Panel title={zh ? zhText(locale, '支援項目對照表') : 'Capability Matrix'} note={zh ? zhText(locale, '「不支援」與「缺少資料」分開標示') : 'Unsupported and missing are explicit states'} className="min-w-0 flex-1 border-r border-rule-2"><div className="min-h-0 flex-1 overflow-auto" {...scrollRegion(zh ? zhText(locale, '支援項目對照表') : 'Capability Matrix')}><table className="rt w-full"><thead><tr><th className="l">{zh ? '功能' : 'Capability'}</th>{VENUES.map((venue) => <th key={venue}>{venue}</th>)}</tr></thead><tbody>{CAPS.map((capability) => <tr key={capability}><td className="l n text-ink-hi">{capability}</td>{VENUES.map((venue) => { const row = quality.data?.venues.find((item) => item.venue === venue); const supported = row?.capabilities[capability]; return <td key={venue}><Badge variant={supported === 'SUPPORTED' ? 'q-fresh' : supported === 'UNSUPPORTED' ? 'q-unsup' : 'q-missing'}>{supported ?? 'UNKNOWN'}</Badge></td> })}</tr>)}</tbody></table></div></Panel>
      <Panel title={zh ? zhText(locale, '資料來源與連線狀態') : 'Per-Origin Transport / Network State'} note={`${requests.length} origins`} className="w-[590px] shrink-0"><div className="min-h-0 flex-1 overflow-auto" {...scrollRegion(zh ? zhText(locale, '傳輸方式') : 'Per-origin transport')}><table className="rt venue-transport w-full"><colgroup>{[130,44,60,84,66,66,44,96].map((width, index) => <col key={index} className={index === 2 || index === 5 ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{(zh ? [zhText(locale, '來源'),zhText(locale, '佇列'),zhText(locale, '進行中'),zhText(locale, '熔斷狀態'),'最近成功',zhText(locale, '最近失敗'),zhText(locale, '失敗'),zhText(locale, '最後錯誤')] : ['Origin','Queue','In Flight','Circuit','Last OK','Last Fail','Fails','Last Error']).map((label, index) => <th className={`${index === 2 || index === 5 ? 'drop-1280' : ''} ${index === 0 || index === 7 ? 'l' : ''}`} key={label}>{label}</th>)}</tr></thead><tbody>{requests.map((request, index) => <tr key={String(request.origin ?? index)}>{['origin','queued','inFlight','circuit','lastSuccessfulAt','lastFailureAt','consecutiveFailures','lastError'].map((key, fieldIndex) => { const origin = originDisplay(request[key]); return <td className={`${fieldIndex === 2 || fieldIndex === 5 ? 'drop-1280' : ''} ${fieldIndex === 0 || fieldIndex === 7 ? 'l' : ''} n`} key={key} title={fieldIndex === 0 ? origin.title : key.includes('At') ? stamp(request[key] as number | null) : undefined}>{fieldIndex === 0 ? origin.host : key.includes('At') && typeof request[key] === 'number' ? compactStamp(request[key] as number, now) : String(request[key] ?? DASH)}</td> })}</tr>)}</tbody></table></div>
        <div className="ph"><span className="pt">{zh ? zhText(locale, '歷史覆蓋限制') : 'Historical Coverage Limits'}</span></div>{historicalRows.map((row) => <div className="mr border-b border-rule" key={row.label}><span className="mk">{row.label}</span><span className="mv text-[9.5px]">{row.value}</span></div>)}
      </Panel>
    </div>
    </>}
  </AppShell>
}
