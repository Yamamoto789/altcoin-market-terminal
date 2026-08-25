import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, ErrorBanner, Panel } from '@/components/primitives'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, pct, utcTime } from '@/design/format'
import { enumLabel } from '@/i18n/display'

export default function EventArchivePage() {
  const repo = useRepository()
  const navigate = useNavigate()
  const { locale } = useI18n()
  const result = usePollingSnapshot(repo.listEventArchive ? () => repo.listEventArchive!(100) : undefined, 'event-archive', 60_000)
  const events = result.data ?? []
  const zh = locale === 'zh-TW'

  return (
    <AppShell
      module={zh ? '事件歷史' : 'Event History'}
      watchCount={0}
      keys={[]}
      status={[
        { key: zh ? '已保存事件' : 'Stored events', value: String(events.length) },
        { key: zh ? '活動中' : 'Active', value: String(events.filter((event) => event.status === 'ACTIVE').length) },
        { key: zh ? '已關閉' : 'Closed', value: String(events.filter((event) => event.status === 'CLOSED').length) },
        { key: zh ? '最近計算' : 'Last calc', value: result.snapshot ? `${utcTime(result.snapshot.computedAt)} UTC` : DASH },
      ]}
    >
      {result.error ? <ErrorBanner title={zh ? '無法載入事件歷史' : 'Event history unavailable'} detail={result.error.message} /> : null}
      <Panel title={zh ? '保存的市場壓力事件' : 'Stored Market Stress Events'} note={zh ? '後端持久化快照；選取事件可重開輪動與地圖' : 'Backend-persisted snapshots; open an event in Rotation or Market Map'}>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-full border-collapse">
            <thead><tr>{(zh
              ? ['事件', '狀態', '機制', '開始', '偵測', '結束', '標的', '跌幅中位數', '恢復中位數', '操作']
              : ['Event', 'Status', 'Regime', 'Started', 'Detected', 'Closed', 'Universe', 'Median DD', 'Median Recovery', 'Actions']
            ).map((label) => <th key={label}>{label}</th>)}</tr></thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id}>
                  <td className="n text-ink-hi">{event.id}</td>
                  <td><Badge variant={event.status === 'ACTIVE' ? 'b-up' : 'b-none'}>{enumLabel(event.status, locale)}</Badge></td>
                  <td>{event.regime}</td>
                  <td className="n">{utcTime(event.startedAt)} UTC</td>
                  <td className="n">{utcTime(event.eventDetectedAt)} UTC</td>
                  <td className="n">{event.closedAt ? `${utcTime(event.closedAt)} UTC` : DASH}</td>
                  <td className="n">{event.universeSize}</td>
                  <td className="n">{pct(event.medianDrawdownPct)}</td>
                  <td className="n">{pct(event.medianRecoveryPct)}</td>
                  <td><div className="flex gap-1"><button className="btn" type="button" onClick={() => navigate(`/rotation?event=${encodeURIComponent(event.id)}`)}>{zh ? '輪動' : 'Rotation'}</button><button className="btn" type="button" onClick={() => navigate(`/map?event=${encodeURIComponent(event.id)}`)}>{zh ? '地圖' : 'Map'}</button></div></td>
                </tr>
              ))}
              {!result.loading && events.length === 0 ? <tr><td colSpan={10} className="p-8 text-center text-ink-3">{zh ? '尚無保存事件。' : 'No stored events.'}</td></tr> : null}
            </tbody>
          </table>
        </div>
      </Panel>
    </AppShell>
  )
}
