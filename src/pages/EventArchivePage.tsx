import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Panel } from '@/components/primitives'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, pct, snapshotStamp, utcFull } from '@/design/format'
import { regimeClass, regimeLabel } from '@/design/state'
import { enumLabel } from '@/i18n/display'

export default function EventArchivePage() {
  const repo = useRepository()
  const direct = Boolean(repo.tape)
  const navigate = useNavigate()
  const { locale, tr } = useI18n()
  const result = usePollingSnapshot(() => repo.listEvents(100), 'event-archive', 60_000)
  const events = result.data ?? []
  const zh = locale === 'zh-TW'
  const count = (value: number) => (result.data ? String(value) : DASH)

  return (
    <AppShell
      module={zh ? '事件歷史' : 'Event History'}
      keys={[]}
      status={[
        { key: direct ? (zh ? '近期事件' : 'Recent events') : zh ? '已保存事件' : 'Stored events', value: count(events.length) },
        { key: zh ? '活動中' : 'Active', value: count(events.filter((event) => event.status === 'ACTIVE').length) },
        { key: zh ? '已關閉' : 'Closed', value: count(events.filter((event) => event.status === 'CLOSED').length) },
        { key: zh ? '最近計算' : 'Last calc', value: snapshotStamp(result.snapshot?.computedAt) },
      ]}
    >
      <SnapshotNotice title={zh ? '無法載入事件歷史' : 'Event history unavailable'} results={[result]} />
      <Panel title={direct ? (zh ? '近期壓力事件' : 'Recent stress event') : zh ? '保存的市場壓力事件' : 'Stored Market Stress Events'} note={direct ? (zh ? '只顯示近 499 根已收盤 K 線偵測到的最近一次事件，無永久存檔' : 'Latest detection within 499 closed bars. No persistent archive.') : zh ? '後端持久化快照；選取事件可重開輪動與地圖' : 'Backend-persisted snapshots; open an event in Rotation or Market Map'}>
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="rt w-full">
            <colgroup>{[128,76,124,122,122,122,64,80,86,168].map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
            <thead><tr>{(zh
              ? ['事件', '狀態', '型態', '開始 (UTC)', '偵測 (UTC)', '結束 (UTC)', '標的', '跌幅中位數', '恢復中位數', '操作']
              : ['Event', 'Status', 'Regime', 'Started (UTC)', 'Detected (UTC)', 'Closed (UTC)', 'Universe', 'Median DD', 'Median Rec', 'Actions']
            ).map((label, index) => <th key={label} className={index === 0 ? 'l' : undefined}>{label}</th>)}</tr></thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id}>
                  <td className="l text-ink-hi" title={event.id}>{event.id}</td>
                  <td><Badge variant={event.status === 'ACTIVE' ? 'b-rot' : 'b-none'}>{event.closeReason === 'HISTORY_LIMIT' ? (zh ? '已過期' : 'Expired') : enumLabel(event.status, locale)}</Badge></td>
                  <td><Badge variant={regimeClass(event.regime)}>{tr(regimeLabel(event.regime))}</Badge></td>
                  <td className="n">{utcFull(event.startedAt)}</td>
                  <td className="n">{utcFull(event.eventDetectedAt)}</td>
                  <td className="n">{utcFull(event.closedAt)}</td>
                  <td className="n">{event.universeSize}</td>
                  <td className="n">{pct(event.medianDrawdownPct, 1)}</td>
                  <td className="n">{pct(event.medianRecoveryPct)}</td>
                  <td className="!py-[2px]"><div className="flex justify-end gap-1"><button className="btn !h-6" type="button" aria-label={`${zh ? '輪動' : 'Rotation'} ${event.id}`} onClick={() => navigate(`/rotation?event=${encodeURIComponent(event.id)}`)}>{zh ? '輪動' : 'Rotation'}</button><button className="btn !h-6" type="button" aria-label={`${zh ? '地圖' : 'Map'} ${event.id}`} onClick={() => navigate(`/map?event=${encodeURIComponent(event.id)}`)}>{zh ? '地圖' : 'Map'}</button></div></td>
                </tr>
              ))}
              {events.length === 0 ? <EmptyRow colSpan={10} result={result} empty={direct ? (zh ? '目前樣本沒有可顯示的事件。' : 'No event available in the current sample.') : zh ? '尚無保存事件。' : 'No stored events.'} /> : null}
            </tbody>
          </table>
        </div>
      </Panel>
    </AppShell>
  )
}
