import { AppShell } from '@/components/shell/AppShell'
import { Badge, ErrorBanner, Label, Panel } from '@/components/primitives'
import { usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, utcTime } from '@/design/format'

const readableBytes = (bytes: number | undefined) => bytes === undefined ? DASH : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const duration = (ms: number | undefined) => ms === undefined ? DASH : `${Math.floor(ms / 3_600_000)}h ${Math.floor(ms % 3_600_000 / 60_000)}m`

export default function OperationsPage() {
  const repo = useRepository()
  const { locale } = useI18n()
  const { symbols } = useWatchlist()
  const result = usePollingSnapshot(repo.getOperations ? () => repo.getOperations!() : undefined, 'operations', 10_000)
  const data = result.data
  const requests = Array.isArray(data?.requests) ? data.requests as Record<string, unknown>[] : []
  const zh = locale === 'zh-TW'
  return <AppShell module={zh ? '系統運行' : 'Operations'} watchCount={symbols.length} keys={[]} status={[
    { key: zh ? '程序' : 'Process', value: data?.process.shuttingDown ? 'SHUTTING_DOWN' : 'RUNNING' },
    { key: zh ? '運行時間' : 'Uptime', value: duration(data?.process.uptimeMs) },
    { key: 'PID', value: String(data?.process.pid ?? DASH) },
    { key: zh ? '計算時間' : 'Computed', value: data ? `${utcTime(data.computedAt)} UTC` : DASH },
  ]}>
    {result.error ? <ErrorBanner title={zh ? '系統遙測無法使用' : 'Operational telemetry unavailable'} detail={result.error.message} /> : null}
    <div className="grid h-[108px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">{[
      ['Node', data?.process.nodeVersion], ['RSS', readableBytes(data?.process.memoryBytes.rss)], ['Heap', readableBytes(data?.process.memoryBytes.heapUsed)],
      [zh ? '外部記憶體' : 'External', readableBytes(data?.process.memoryBytes.external)], [zh ? '計數器' : 'Counters', data?.semantics.countersResetOnRestart ? 'PROCESS LOCAL' : DASH], [zh ? '憑證' : 'Credentials', data?.semantics.containsCredentials ? 'UNSAFE' : 'REDACTED'],
    ].map(([label, value]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={String(label)}><Label>{label}</Label><div className="n mt-2 text-[12px] text-ink-hi">{value ?? DASH}</div></div>)}</div>
    <div className="grid min-h-0 flex-1 grid-cols-2 gap-px bg-rule-2">
      <Panel title={zh ? '服務與收集' : 'Services and Collection'} note={zh ? '程序內有界遙測' : 'Bounded process-local telemetry'}><div className="min-h-0 flex-1 overflow-auto p-3"><pre className="whitespace-pre-wrap break-all text-[9.5px] leading-relaxed text-ink-2">{JSON.stringify({ snapshot: data?.snapshot, collection: data?.collection, opportunities: data?.opportunities }, null, 2)}</pre></div></Panel>
      <Panel title={zh ? '請求傳輸' : 'Request Transport'} note={`${requests.length} origins`}><div className="min-h-0 flex-1 overflow-auto"><table className="w-full border-collapse"><thead><tr>{(zh ? ['來源','佇列','進行中','斷路器','成功','失敗','失敗數','最後錯誤'] : ['Origin','Queue','In Flight','Circuit','Last OK','Last Fail','Fails','Last Error']).map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{requests.map((request, index) => <tr key={String(request.origin ?? index)}>{['origin','queue','inFlight','circuit','lastSuccessAt','lastFailureAt','consecutiveFailures','lastError'].map((key) => <td className="n" key={key}>{String(request[key] ?? DASH)}</td>)}</tr>)}</tbody></table><div className="border-t border-rule p-3"><Label>{zh ? '儲存維護' : 'Storage Maintenance'}</Label><pre className="mt-2 whitespace-pre-wrap text-[9.5px] text-ink-3">{JSON.stringify(data?.storageMaintenance ?? {}, null, 2)}</pre></div></div></Panel>
    </div>
    <div className="flex h-[34px] shrink-0 items-center gap-3 border-t border-rule-2 bg-panel-2 px-[14px]"><Badge variant={data?.semantics.apiReadsTriggerExchangeRequests === false ? 'b-up' : 'b-warn'}>CACHED READS</Badge><span className="text-[9.5px] text-ink-3">{zh ? 'API 讀取不會觸發交易所請求；錯誤內容已清理。' : 'API reads do not trigger exchange requests; errors are sanitised.'}</span></div>
  </AppShell>
}
