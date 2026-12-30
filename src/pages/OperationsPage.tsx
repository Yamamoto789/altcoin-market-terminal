import { zhText } from '@/i18n/labels'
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
const engineLabel = (value: unknown) => {
  if (value === 'native') return 'Rust · Node-API'
  if (value === 'wasm' || value === 'rust-wasm') return 'Rust · Wasm'
  return value === 'ts' ? 'TypeScript' : DASH
}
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
  const compute = asRecord(snapshotOps.compute)
  const batch = asRecord(compute.lastBatch)
  const rebuilds = asRecord(snapshotOps.rebuilds)
  const snapshotCoverage = asRecord(snapshotOps.coverage)
  const snapshotStorage = asRecord(snapshotOps.storage)
  const eventOps = asRecord(snapshotOps.event)
  const collection = asRecord(data?.collection)
  const streams = Array.isArray(collection.ingestion) ? collection.ingestion.map(asRecord) : []
  const streamTotal = (key: string) => streams.length
    ? shown(streams.reduce((sum, row) => sum + Number(row[key] ?? 0), 0)) : DASH
  const collectionCoverage = asRecord(collection.coverage)
  const collectionStorage = asRecord(collection.storage)
  const opportunities = asRecord(data?.opportunities)
  const opportunityOps = asRecord(opportunities.operations)
  const calculations = asRecord(opportunityOps.calculations)
  const opportunityStorage = asRecord(opportunityOps.storage)
  const maintenance = asRecord(data?.storageMaintenance)
  const capacity = asRecord(maintenance.capacity)
  const label = (en: string, tw: string, cn: string) => locale === 'en' ? en : locale === 'zh-CN' ? cn : tw
  const diskBytes = (value: unknown) => typeof value === 'number' ? readableBytes(value) : DASH
  const retention = asRecord(maintenance.retentionMs)
  const zh = locale !== 'en'

  const panels: { title: string; rows: [string, ReactNode][] }[] = [
    { title: label('Compute Engines', '計算引擎', '计算引擎'), rows: [
      [label('Snapshots', '快照', '快照'), engineLabel(compute.engine)],
      [label('Venue data', '交易所行情', '交易所行情'), engineLabel(collection.computeEngine)],
      [label('Opportunity scans', '機會掃描', '机会扫描'), engineLabel(opportunityOps.computeEngine)],
      [label('Worker starts', 'Worker 啟動次數', 'Worker 启动次数'), shown(compute.workerStarts)],
    ] },
    { title: label('Latest Snapshot Batch', '最近一次快照運算', '最近一次快照运算'), rows: [
      [label('Bars sent', '傳送 K 線數', '传送 K 线数'), shown(batch.barsSent)],
      [label('Bars reused', '沿用 K 線數', '沿用 K 线数'), shown(batch.barsReused)],
      [label('Stress samples computed', '重算壓力樣本數', '重算压力样本数'), shown(batch.sectionsComputed)],
      [label('Stress samples reused', '沿用壓力樣本數', '沿用压力样本数'), shown(batch.sectionsReused)],
    ] },
    { title: label('Active Streams', '目前行情串流', '当前行情流'), rows: [
      [label('Frames received', '收到訊息', '收到消息'), streamTotal('receivedFrames')],
      [label('Frames queued', '等待處理', '等待处理'), streamTotal('queuedFrames')],
      [label('Backpressure drains', '佇列滿載處理次數', '队列满载处理次数'), streamTotal('backpressureDrains')],
      [label('Fallback decodes', '交回 TS 解碼', '交回 TS 解码'), streamTotal('deferredFrames')],
    ] },
    { title: zh ? zhText(locale, '程序與執行時間') : 'Process and Uptime', rows: [['Uptime', elapsed(data?.process.uptimeMs)], ['Started', at(data?.process.startedAt)], ['PID', shown(data?.process.pid)], ['Node', shown(data?.process.nodeVersion)]] },
    { title: zh ? zhText(locale, '快照週期') : 'Snapshot Cycles', rows: [[zh ? zhText(locale, '嘗試') : 'Attempts', shown(rebuilds.attempts)], [zh ? '成功' : 'Successes', shown(rebuilds.successes)], [zh ? zhText(locale, '失敗') : 'Failures', shown(rebuilds.failures)], [zh ? '最近完成' : 'Last completed', at(rebuilds.lastCompletedAt)]] },
    { title: zh ? zhText(locale, '資料擷取') : 'Collectors', rows: [[zh ? zhText(locale, '已啟動') : 'Started', shown(collection.started)], [zh ? '更新中' : 'Refreshing', shown(collection.refreshing)], [zh ? zhText(locale, '更新週期') : 'Refresh cycles', shown(collection.refreshCycles)], [zh ? zhText(locale, '最近耗時') : 'Last duration ms', shown(collection.lastRefreshDurationMs)]] },
    { title: zh ? zhText(locale, '覆蓋率') : 'Coverage', rows: [[zh ? zhText(locale, '已分析標的') : 'Market computed', shown(snapshotCoverage.computed)], [zh ? zhText(locale, '市場請求') : 'Market requested', shown(snapshotCoverage.requested)], [zh ? zhText(locale, '交易所 / 資料流') : 'Venues / feeds', `${shown(collectionCoverage.venues)} / ${shown(collectionCoverage.feeds)}`], [zh ? zhText(locale, '追蹤標的') : 'Tracked', shown(collectionCoverage.tracked)]] },
    { title: zh ? zhText(locale, '請求與重試') : 'Requests and Retries', rows: [[zh ? zhText(locale, '來源') : 'Origins', data ? shown(requests.length) : DASH], [zh ? zhText(locale, '失敗') : 'Failures', data ? shown(requests.reduce((sum, request) => sum + Number(request.consecutiveFailures ?? 0), 0)) : DASH], [zh ? zhText(locale, '重試') : 'Retries', data ? shown(requests.reduce((sum, request) => sum + Number(request.totalRetries ?? 0), 0)) : DASH], [zh ? zhText(locale, '已熔斷') : 'Open circuits', data ? shown(requests.filter((request) => request.circuit === 'OPEN').length) : DASH]] },
    { title: zh ? zhText(locale, '儲存活動') : 'Storage Activity', rows: [[zh ? zhText(locale, '快照寫入') : 'Snapshot writes', shown(snapshotStorage.writes)], [zh ? zhText(locale, '收集寫入') : 'Collector writes', shown(collectionStorage.writes)], [zh ? zhText(locale, '機會寫入') : 'Opportunity writes', shown(opportunityStorage.writes)], [zh ? zhText(locale, '寫入失敗') : 'Write failures', data ? shown(Number(snapshotStorage.writeFailures ?? 0) + Number(collectionStorage.writeFailures ?? 0) + Number(opportunityStorage.writeFailures ?? 0)) : DASH]] },
    { title: zh ? zhText(locale, '事件與機會計算') : 'Events and Opportunities', rows: [[zh ? zhText(locale, '事件偵測') : 'Event detections', shown(eventOps.detections)], [zh ? zhText(locale, '事件警報') : 'Event alerts', shown(eventOps.alertsDetected)], [zh ? zhText(locale, '機會計算') : 'Calculations', shown(calculations.attempts)], [zh ? zhText(locale, '試算失敗') : 'Calculation failures', shown(calculations.failures)]] },
    { title: zh ? zhText(locale, '保留與維護') : 'Retention and Maintenance', rows: [[zh ? zhText(locale, '維護啟用') : 'Enabled', shown(maintenance.enabled)], [zh ? zhText(locale, '維護嘗試') : 'Attempts', shown(maintenance.attempts)], [zh ? zhText(locale, 'K 線保留') : 'Candle retention', elapsed(typeof retention.candles === 'number' ? retention.candles : undefined)], [zh ? zhText(locale, '清算資料保留時間') : 'Liquidation retention', elapsed(typeof retention.liquidations === 'number' ? retention.liquidations : undefined)]] },
    { title: zh ? zhText(locale, '關閉狀態') : 'Shutdown State', rows: [[zh ? zhText(locale, '關閉中') : 'Shutting down', shown(data?.process.shuttingDown)], [zh ? zhText(locale, '訊號') : 'Signal', shown(data?.process.shutdownSignal)], ['RSS', readableBytes(data?.process.memoryBytes.rss)], ['Heap', readableBytes(data?.process.memoryBytes.heapUsed)]] },
  ]

  return <AppShell module={zh ? zhText(locale, '系統運行') : 'Operations'} keys={[]} status={[
    { key: zh ? zhText(locale, '程序') : 'Process', value: enumLabel(!data || result.error ? 'UNKNOWN' : data.process.shuttingDown ? 'SHUTTING_DOWN' : 'RUNNING', locale) },
    { key: zh ? zhText(locale, '執行時間') : 'Uptime', value: elapsed(data?.process.uptimeMs) },
    { key: 'PID', value: String(data?.process.pid ?? DASH) },
    { key: zh ? zhText(locale, '計算時間') : 'Computed', value: snapshotStamp(data?.computedAt) },
  ]}>
    {maintenance.enabled === true && <div className="flex shrink-0 flex-wrap gap-x-4 border-b border-rule-2 px-[14px] py-2 text-[11px]">
      {capacity.lowSpace === true && <strong role="alert" className="text-red-500">{label('Low disk space', '磁碟空間不足', '磁盘空间不足')}</strong>}
      <span>{label('Free disk space', '磁碟可用空間', '磁盘可用空间')} {diskBytes(capacity.availableBytes)}</span>
      <span>{label('Warning threshold', '警示門檻', '警告阈值')} {diskBytes(capacity.minFreeBytes)}</span>
      <span>SQLite {diskBytes(capacity.databaseBytes)}</span><span>WAL {diskBytes(capacity.walBytes)}</span>
      <span>{label('Change since last check', '較上次檢查增減', '较上次检查增减')} {diskBytes(capacity.changeBytes)}</span>
      <span>{label('Checked', '檢查時間', '检查时间')} {at(capacity.sampledAt)}</span>
    </div>}
    <SnapshotNotice title={zh ? zhText(locale, '無法更新系統狀態') : 'Operational telemetry could not be refreshed'} results={[result]} />
    <div className="grid h-[108px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">{[
      ['Node', data?.process.nodeVersion], ['RSS', readableBytes(data?.process.memoryBytes.rss)], ['Heap', readableBytes(data?.process.memoryBytes.heapUsed)],
      [zh ? zhText(locale, '外部記憶體') : 'External', readableBytes(data?.process.memoryBytes.external)], [zh ? zhText(locale, '計數器') : 'Counters', data?.semantics.countersResetOnRestart ? 'PROCESS LOCAL' : DASH], [zh ? zhText(locale, '憑證') : 'Credentials', !data ? DASH : data.semantics.containsCredentials ? 'UNSAFE' : 'REDACTED'],
    ].map(([label, value]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={String(label)}><Label>{label}</Label><div className="n mt-2 text-[12px] text-ink-hi">{value ?? DASH}</div></div>)}</div>

    <div className="operations-grid grid shrink-0 grid-cols-3 gap-px bg-rule-2">{panels.map((panel) => <Metrics key={panel.title} {...panel} />)}</div>

    <Panel title={zh ? zhText(locale, '請求傳輸') : 'Request Transport'} note={`${requests.length} ${zh ? zhText(locale, '來源') : 'origins'}`} className="min-h-[180px] shrink-0 border-t border-rule-2"><div className="overflow-auto" {...scrollRegion(zh ? zhText(locale, '請求傳輸') : 'Request Transport')}><table className="rt operations-transport w-full"><colgroup>{[160,60,72,100,94,94,58,62,240].map((width, index) => <col key={index} style={{ width }} />)}</colgroup><thead><tr>{(zh ? [zhText(locale, '來源'),zhText(locale, '佇列'),zhText(locale, '進行中'),zhText(locale, '熔斷狀態'),'成功',zhText(locale, '失敗'),zhText(locale, '失敗數'),zhText(locale, '重試'),zhText(locale, '最後錯誤')] : ['Origin','Queue','In Flight','Circuit','Last OK','Last Fail','Fails','Retries','Last Error']).map((label, index) => <th className={index === 0 || index === 8 ? 'l' : ''} key={label}>{label}</th>)}</tr></thead><tbody>{requests.map((request, index) => <tr key={String(request.origin ?? index)}>{['origin','queued','inFlight','circuit','lastSuccessfulAt','lastFailureAt','consecutiveFailures','totalRetries','lastError'].map((key) => { const origin = originDisplay(request[key]); return <td className={`${key === 'origin' || key === 'lastError' ? 'l' : ''} n`} key={key} title={key === 'origin' ? origin.title : key.includes('At') ? String(at(request[key])) : undefined}>{key === 'origin' ? origin.host : typeof request[key] === 'number' && key.includes('At') ? utcStamp(request[key]) : shown(request[key])}</td> })}</tr>)}</tbody></table></div></Panel>
    <div className="flex h-[34px] shrink-0 items-center gap-3 border-t border-rule-2 bg-panel-2 px-[14px]"><Badge variant={data?.semantics.apiReadsTriggerExchangeRequests === false ? 'b-rot' : 'b-warn'}>CACHED READS</Badge><span className="text-[9.5px] text-ink-3">{zh ? zhText(locale, '讀取 API 不會向交易所發送請求。錯誤訊息已隱去敏感資訊。') : 'API reads do not trigger exchange requests; errors are sanitised.'}</span><span className="n ml-auto text-[9.5px] text-ink-3">{zh ? zhText(locale, '健康狀態') : 'health'} {shown(snapshotHealth.ok)}</span></div>
  </AppShell>
}
