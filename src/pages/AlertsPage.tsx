import { useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, ErrorBanner, Label, Panel } from '@/components/primitives'
import { usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, utcTime } from '@/design/format'
import type { AlertRuleType } from '@/data/terminal-types'

const TYPES: AlertRuleType[] = ['MARKET_STRESS_EVENT_DETECTED','SYMBOL_CROSSES_EMA200','SYMBOL_RECOVERY_THRESHOLD','WATCHLIST_CONDITION','FUNDING_EXTREME','OI_REGIME_CHANGE','CROSS_EXCHANGE_OPPORTUNITY']

export default function AlertsPage() {
  const repo = useRepository()
  const { id: editorId } = useParams()
  const [params, setParams] = useSearchParams()
  const { locale } = useI18n()
  const { symbols } = useWatchlist()
  const requestedView = params.get('view')
  const view = requestedView === 'triggered' || requestedView === 'acknowledged' ? requestedView : 'rules'
  const rules = usePollingSnapshot(repo.getAlertRules ? () => repo.getAlertRules!() : undefined, 'alert-rules', 30_000)
  const events = usePollingSnapshot(repo.getAlertEvents ? () => repo.getAlertEvents!(view === 'triggered' ? 'TRIGGERED' : view === 'acknowledged' ? 'ACKNOWLEDGED' : undefined) : undefined, `alert-events:${view}`, 30_000)
  const [type, setType] = useState<AlertRuleType>('MARKET_STRESS_EVENT_DETECTED')
  const [symbol, setSymbol] = useState('')
  const [parameters, setParameters] = useState('{}')
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const zh = locale === 'zh-TW'
  const selectedRule = rules.data?.find((rule) => rule.id === editorId) ?? null

  const mutate = async (run: () => Promise<unknown>) => {
    setBusy(true); setMutationError(null)
    try { await run(); rules.reload(); events.reload() } catch (error) { setMutationError(error instanceof Error ? error.message : String(error)) } finally { setBusy(false) }
  }
  const create = () => mutate(async () => {
    if (!repo.createAlertRule) throw new Error('UNSUPPORTED: alert mutations unavailable')
    const parsed = JSON.parse(parameters) as Record<string, unknown>
    await repo.createAlertRule({ type, enabled: true, symbol: symbol.trim().toUpperCase() || null, venue: null, parameters: parsed })
  })

  return <AppShell module={zh ? '警報' : 'Alerts'} watchCount={symbols.length} keys={[]} status={[
    { key: zh ? '規則' : 'Rules', value: String(rules.data?.length ?? 0) }, { key: zh ? '已啟用' : 'Enabled', value: String(rules.data?.filter((rule) => rule.enabled).length ?? 0) },
    { key: zh ? '已觸發' : 'Triggered', value: String(events.data?.filter((event) => event.status === 'TRIGGERED').length ?? 0) }, { key: zh ? '檢視' : 'View', value: view.toUpperCase() },
  ]}>
    {rules.error || events.error || mutationError ? <ErrorBanner title={zh ? '警報資料或操作失敗' : 'Alert data or operation failed'} detail={mutationError ?? rules.error?.message ?? events.error?.message} /> : null}
    <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{zh ? '檢視' : 'View'}</Label>{(['rules','triggered','acknowledged'] as const).map((item) => <Chip key={item} active={view === item} onClick={() => setParams(item === 'rules' ? {} : { view: item }, { replace: true })}>{item.toUpperCase()}</Chip>)}</div>
    {view === 'rules' ? <div className="flex min-h-0 flex-1"><Panel title={zh ? '警報規則' : 'Alert Rules'} note={zh ? '僅提供後端支援的七種類型' : 'Exactly the seven backend-supported types'} className="min-w-0 flex-1 border-r border-rule-2"><div className="min-h-0 flex-1 overflow-auto"><table className="rt min-w-[842px] w-full"><colgroup>{[44,196,88,78,218,80,46,92].map((width, index) => <col key={index} style={{ width }} />)}</colgroup><thead><tr>{(zh ? ['開啟','類型','標的','交易所','參數','最近觸發','事件','操作'] : ['On','Type','Symbol','Venue','Parameters','Last Trigger','Events','Actions']).map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{(rules.data ?? []).map((rule) => { const matching = (events.data ?? []).filter((event) => event.ruleId === rule.id); const last = matching.reduce<number | null>((latest, event) => latest === null || event.triggeredAt > latest ? event.triggeredAt : latest, null); return <tr className={selectedRule?.id === rule.id ? 'sel' : ''} key={rule.id}><td><button type="button" className="btn" disabled={busy} onClick={() => mutate(async () => { if (!repo.updateAlertRule) throw new Error('UNSUPPORTED'); await repo.updateAlertRule(rule.id, { enabled: !rule.enabled }) })}>{rule.enabled ? 'ON' : 'OFF'}</button></td><td className="l n">{rule.type}</td><td className="n">{rule.symbol ?? DASH}</td><td>{rule.venue ?? DASH}</td><td className="l n max-w-[260px] truncate">{JSON.stringify(rule.parameters)}</td><td className="n">{last === null ? DASH : `${utcTime(last)} UTC`}</td><td className="n">{matching.length}</td><td><button type="button" className="btn" disabled={busy} onClick={() => { if (window.confirm(zh ? '刪除此警報規則？' : 'Delete this alert rule?')) void mutate(async () => { if (!repo.deleteAlertRule) throw new Error('UNSUPPORTED'); await repo.deleteAlertRule(rule.id) }) }}>{zh ? '刪除' : 'Delete'}</button></td></tr>})}</tbody></table></div></Panel><aside className="flex w-[352px] shrink-0 flex-col overflow-auto bg-panel"><div className="ph"><span className="pt">{zh ? '新增規則' : 'New Rule'}</span></div><div className="flex flex-col gap-3 p-3"><Label>{zh ? '類型' : 'Type'}</Label><select className="q w-full" value={type} onChange={(event) => setType(event.target.value as AlertRuleType)}>{TYPES.map((item) => <option key={item}>{item}</option>)}</select><Label>{zh ? '標的（可留空）' : 'Symbol (optional)'}</Label><input className="q w-full" value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="BTCUSDT"/><Label>{zh ? '參數 JSON' : 'Parameters JSON'}</Label><textarea className="q h-28 w-full py-2" value={parameters} onChange={(event) => setParameters(event.target.value)}/><button type="button" className="btn pri" disabled={busy} onClick={() => void create()}>{zh ? '建立規則' : 'Create Rule'}</button><div className="text-[9.5px] leading-relaxed text-ink-3">{zh ? '參數名稱與門檻由後端規則合約驗證。規則不會觸發下單。' : 'Parameter names and thresholds follow the backend rule contract. Rules never place orders.'}</div></div></aside></div> : <Panel title={view === 'triggered' ? (zh ? '已觸發事件' : 'Triggered Events') : (zh ? '已確認事件' : 'Acknowledged Events')} note={`${events.data?.length ?? 0}`}><div className="min-h-0 flex-1 overflow-auto"><table className="rt min-w-[858px] w-full"><colgroup>{[108,88,184,86,94,214,84].map((width, index) => <col key={index} style={{ width }} />)}</colgroup><thead><tr>{(zh ? ['狀態','觸發時間','類型','標的','交易所','內容','確認'] : ['Status','Triggered','Type','Symbol','Venue','Payload','Acknowledge']).map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{(events.data ?? []).map((event) => <tr key={event.id}><td><Badge variant={event.status === 'TRIGGERED' ? 'b-warn' : 'b-none'}>{event.status}</Badge></td><td className="n">{utcTime(event.triggeredAt)} UTC</td><td className="n">{event.type}</td><td className="n">{event.symbol ?? DASH}</td><td>{event.venue ?? DASH}</td><td className="n max-w-[300px] truncate">{JSON.stringify(event.payload)}</td><td>{event.status === 'TRIGGERED' ? <button type="button" className="btn" disabled={busy} onClick={() => void mutate(async () => { if (!repo.acknowledgeAlert) throw new Error('UNSUPPORTED'); await repo.acknowledgeAlert(event.id) })}>{zh ? '確認' : 'Acknowledge'}</button> : DASH}</td></tr>)}</tbody></table></div></Panel>}
  </AppShell>
}
