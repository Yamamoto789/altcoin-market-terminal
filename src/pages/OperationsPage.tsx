import type { ReactNode } from 'react'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Label, Panel } from '@/components/primitives'
import { SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, snapshotStamp, utcStamp } from '@/design/format'
import { scrollRegion } from '@/lib/focus'
import { enumLabel } from '@/i18n/display'

const readableBytes = (bytes: number | undefined) => bytes === undefined ? DASH : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const elapsed = (ms: number | undefined) => ms === undefined ? DASH : `${Math.floor(ms / 3_600_000)}h ${Math.floor(ms % 3_600_000 / 60_000)}m`
const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
const shown = (value: unknown): ReactNode => value === null || value === undefined ? DASH : typeof value === 'boolean' ? (value ? 'YES' : 'NO') : typeof value === 'number' ? value.toLocaleString('en-US') : String(value)
const at = (value: unknown) => typeof value === 'number' ? snapshotStamp(value) : DASH
const originDisplay = (value: unknown) => {
  const text = String(value ?? '')
  try { const parsed = new URL(text); return { host: parsed.host, title: parsed.origin } } catch { const clean = text.split(/[?#]/)[0].replace(/^https?:\/\//, '').replace(/^.*@/, ''); return { host: clean.split('/')[0] || DASH, title: clean || DASH } }
}

function Metrics({ title, rows }: { title: string; rows: [string, ReactNode][] }) {
  const { tr } = useI18n()
  return <Panel title={title}>{rows.map(([key, value]) => <div className="mr border-b border-rule" key={key}><span className="mk">{tr(key)}</span><span className="mv">{value}</span></div>)}</Panel>
}

export default function OperationsPage() {
  const repo = useRepository()
  const { locale } = useI18n()
  const result = usePollingSnapshot(repo.getOperations ? () => repo.getOperations!() : undefined, 'operations', 10_000)
  const data = result.data
  const requests = Array.isArray(data?.requests) ? data.requests.map(asRecord) : []
  const snapshot = asRecord(data?.snapshot)
  const snapshotHealth = asRecord(snapshot.health)
  const snapshotOps = asRecord(snapshot.operations)
  const rebuilds = asRecord(snapshotOps.rebuilds)
  const snapshotCoverage = asRecord(snapshotOps.coverage)
  const snapshotStorage = asRecord(snapshotOps.storage)
  const eventOps = asRecord(snapshotOps.event)
  const collection = asRecord(data?.collection)
  const collectionCoverage = asRecord(collection.coverage)
  const collectionStorage = asRecord(collection.storage)
  const opportunities = asRecord(data?.opportunities)
  const opportunityOps = asRecord(opportunities.operations)
  const calculations = asRecord(opportunityOps.calculations)
  const opportunityStorage = asRecord(opportunityOps.storage)
  const maintenance = asRecord(data?.storageMaintenance)
  const retention = asRecord(maintenance.retentionMs)
  const zh = locale === 'zh-TW'

  const panels: { title: string; rows: [string, ReactNode][] }[] = [
    { title: zh ? '程序與運行時間' : 'Process and Uptime', rows: [['Uptime', elapsed(data?.process.uptimeMs)], ['Started', at(data?.process.startedAt)], ['PID', shown(data?.process.pid)], ['Node', shown(data?.process.nodeVersion)]] },
    { title: zh ? '快照週期' : 'Snapshot Cycles', rows: [[zh ? '嘗試' : 'Attempts', shown(rebuilds.attempts)], [zh ? '成功' : 'Successes', shown(rebuilds.successes)], [zh ? '失敗' : 'Failures', shown(rebuilds.failures)], [zh ? '最近完成' : 'Last completed', at(rebuilds.lastCompletedAt)]] },
    { title: zh ? '收集器' : 'Collectors', rows: [[zh ? '已啟動' : 'Started', shown(collection.started)], [zh ? '更新中' : 'Refreshing', shown(collection.refreshing)], [zh ? '更新週期' : 'Refresh cycles', shown(collection.refreshCycles)], [zh ? '最近耗時' : 'Last duration ms', shown(collection.lastRefreshDurationMs)]] },
    { title: zh ? '覆蓋率' : 'Coverage', rows: [[zh ? '市場已計算' : 'Market computed', shown(snapshotCoverage.computed)], [zh ? '市場請求' : 'Market requested', shown(snapshotCoverage.requested)], [zh ? '交易所 / 資料流' : 'Venues / feeds', `${shown(collectionCoverage.venues)} / ${shown(collectionCoverage.feeds)}`], [zh ? '追蹤標的' : 'Tracked', shown(collectionCoverage.tracked)]] },
    { title: zh ? '請求與重試' : 'Requests and Retries', rows: [[zh ? '來源' : 'Origins', data ? shown(requests.length) : DASH], [zh ? '失敗' : 'Failures', data ? shown(requests.reduce((sum, request) => sum + Number(request.consecutiveFailures ?? 0), 0)) : DASH], [zh ? '重試' : 'Retries', data ? shown(requests.reduce((sum, request) => sum + Number(request.totalRetries ?? 0), 0)) : DASH], [zh ? '開啟斷路器' : 'Open circuits', data ? shown(requests.filter((request) => request.circuit === 'OPEN').length) : DASH]] },
    { title: zh ? '儲存活動' : 'Storage Activity', rows: [[zh ? '快照寫入' : 'Snapshot writes', shown(snapshotStorage.writes)], [zh ? '收集寫入' : 'Collector writes', shown(collectionStorage.writes)], [zh ? '機會寫入' : 'Opportunity writes', shown(opportunityStorage.writes)], [zh ? '寫入失敗' : 'Write failures', data ? shown(Number(snapshotStorage.writeFailures ?? 0) + Number(collectionStorage.writeFailures ?? 0) + Number(opportunityStorage.writeFailures ?? 0)) : DASH]] },
    { title: zh ? '事件與機會計算' : 'Events and Opportunities', rows: [[zh ? '事件偵測' : 'Event detections', shown(eventOps.detections)], [zh ? '事件警報' : 'Event alerts', shown(eventOps.alertsDetected)], [zh ? '機會計算' : 'Calculations', shown(calculations.attempts)], [zh ? '機會失敗' : 'Calculation failures', shown(calculations.failures)]] },
    { title: zh ? '保留與維護' : 'Retention and Maintenance', rows: [[zh ? '維護啟用' : 'Enabled', shown(maintenance.enabled)], [zh ? '維護嘗試' : 'Attempts', shown(maintenance.attempts)], [zh ? 'K 線保留' : 'Candle retention', elapsed(typeof retention.candles === 'number' ? retention.candles : undefined)], [zh ? '清算保留' : 'Liquidation retention', elapsed(typeof retention.liquidations === 'number' ? retention.liquidations : undefined)]] },
    { title: zh ? '關閉狀態' : 'Shutdown State', rows: [[zh ? '關閉中' : 'Shutting down', shown(data?.process.shuttingDown)], [zh ? '訊號' : 'Signal', shown(data?.process.shutdownSignal)], ['RSS', readableBytes(data?.process.memoryBytes.rss)], ['Heap', readableBytes(data?.process.memoryBytes.heapUsed)]] },
  ]

  return <AppShell module={zh ? '系統運行' : 'Operations'} keys={[]} status={[
    { key: zh ? '程序' : 'Process', value: enumLabel(!data || result.error ? 'UNKNOWN' : data.process.shuttingDown ? 'SHUTTING_DOWN' : 'RUNNING', locale) },
    { key: zh ? '運行時間' : 'Uptime', value: elapsed(data?.process.uptimeMs) },
    { key: 'PID', value: String(data?.process.pid ?? DASH) },
    { key: zh ? '計算時間' : 'Computed', value: snapshotStamp(data?.computedAt) },
  ]}>
    <SnapshotNotice title={zh ? '系統遙測無法更新' : 'Operational telemetry could not be refreshed'} results={[result]} />
    <div className="grid h-[108px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">{[
      ['Node', data?.process.nodeVersion], ['RSS', readableBytes(data?.process.memoryBytes.rss)], ['Heap', readableBytes(data?.process.memoryBytes.heapUsed)],
      [zh ? '外部記憶體' : 'External', readableBytes(data?.process.memoryBytes.external)], [zh ? '計數器' : 'Counters', data?.semantics.countersResetOnRestart ? 'PROCESS LOCAL' : DASH], [zh ? '憑證' : 'Credentials', !data ? DASH : data.semantics.containsCredentials ? 'UNSAFE' : 'REDACTED'],
    ].map(([label, value]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={String(label)}><Label>{label}</Label><div className="n mt-2 text-[12px] text-ink-hi">{value ?? DASH}</div></div>)}</div>

    <div className="operations-grid grid shrink-0 grid-cols-3 gap-px bg-rule-2">{panels.map((panel) => <Metrics key={panel.title} {...panel} />)}</div>

    <Panel title={zh ? '請求傳輸' : 'Request Transport'} note={`${requests.length} ${zh ? '來源' : 'origins'}`} className="min-h-[180px] shrink-0 border-t border-rule-2"><div className="overflow-auto" {...scrollRegion(zh ? '請求傳輸' : 'Request Transport')}><table className="rt operations-transport w-full"><colgroup>{[160,60,72,100,94,94,58,62,240].map((width, index) => <col key={index} style={{ width }} />)}</colgroup><thead><tr>{(zh ? ['來源','佇列','進行中','斷路器','成功','失敗','失敗數','重試','最後錯誤'] : ['Origin','Queue','In Flight','Circuit','Last OK','Last Fail','Fails','Retries','Last Error']).map((label, index) => <th className={index === 0 || index === 8 ? 'l' : ''} key={label}>{label}</th>)}</tr></thead><tbody>{requests.map((request, index) => <tr key={String(request.origin ?? index)}>{['origin','queued','inFlight','circuit','lastSuccessfulAt','lastFailureAt','consecutiveFailures','totalRetries','lastError'].map((key) => { const origin = originDisplay(request[key]); return <td className={`${key === 'origin' || key === 'lastError' ? 'l' : ''} n`} key={key} title={key === 'origin' ? origin.title : key.includes('At') ? String(at(request[key])) : undefined}>{key === 'origin' ? origin.host : typeof request[key] === 'number' && key.includes('At') ? utcStamp(request[key]) : shown(request[key])}</td> })}</tr>)}</tbody></table></div></Panel>
    <div className="flex h-[34px] shrink-0 items-center gap-3 border-t border-rule-2 bg-panel-2 px-[14px]"><Badge variant={data?.semantics.apiReadsTriggerExchangeRequests === false ? 'b-rot' : 'b-warn'}>CACHED READS</Badge><span className="text-[9.5px] text-ink-3">{zh ? 'API 讀取不會觸發交易所請求；錯誤內容已清理。' : 'API reads do not trigger exchange requests; errors are sanitised.'}</span><span className="n ml-auto text-[9.5px] text-ink-3">{zh ? '健康狀態' : 'health'} {shown(snapshotHealth.ok)}</span></div>
  </AppShell>
}
