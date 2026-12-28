import { zhText } from '@/i18n/labels'
import { useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, ErrorBanner, Label, Panel } from '@/components/primitives'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { compactStamp, DASH, snapshotStamp, utcStamp } from '@/design/format'
import { useNow } from '@/data/repository'
import { enumLabel } from '@/i18n/display'
import { useRemovalFocus } from '@/lib/focus'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { parameterTemplate, parseAlertParameters, type ParsedParameters } from '@/data/alert-parameters'
import type { AlertRuleType } from '@/data/terminal-types'

const TYPES: AlertRuleType[] = ['MARKET_STRESS_EVENT_DETECTED','SYMBOL_CROSSES_EMA200','SYMBOL_RECOVERY_THRESHOLD','WATCHLIST_CONDITION','FUNDING_EXTREME','OI_REGIME_CHANGE','CROSS_EXCHANGE_OPPORTUNITY']

function parameterProblem(parsed: Extract<ParsedParameters, { ok: false }>, locale: 'en' | 'zh-TW' | 'zh-CN'): string {
  const zh = locale !== 'en'
  if (parsed.reason === 'NOT_JSON') return zh ? zhText(locale, '參數不是有效的 JSON。') : 'Parameters are not valid JSON.'
  if (parsed.reason === 'NOT_OBJECT') return zh ? zhText(locale, '參數必須是 JSON 物件。') : 'Parameters must be a JSON object.'
  if (parsed.reason === 'NUMBER_REQUIRED') return zh ? (locale === 'zh-CN' ? `请为以下参数填入有效数值：${parsed.key}，否则无法触发提醒。` : `請為以下參數填入有效數值：${parsed.key}，否則無法觸發警報。`) : `This type needs a valid number for ${parsed.key}; without it the rule can never fire.`
  return zh ? (locale === 'zh-CN' ? `${parsed.key} 必须是 ${parsed.values?.join(' 或 ')}。` : `${parsed.key} 必須是 ${parsed.values?.join(' 或 ')}。`) : `${parsed.key} must be ${parsed.values?.join(' or ')}.`
}

export default function AlertsPage() {
  const repo = useRepository()
  const { id: editorId } = useParams()
  const [params, setParams] = useSearchParams()
  const { locale } = useI18n()
  const requestedView = params.get('view')
  const view = requestedView === 'triggered' || requestedView === 'acknowledged' ? requestedView : 'rules'
  const rules = usePollingSnapshot(repo.getAlertRules ? () => repo.getAlertRules!() : undefined, 'alert-rules', 30_000)
  const events = usePollingSnapshot(repo.getAlertEvents ? () => repo.getAlertEvents!(view === 'triggered' ? 'TRIGGERED' : view === 'acknowledged' ? 'ACKNOWLEDGED' : undefined) : undefined, `alert-events:${view}`, 30_000)
  const [type, setType] = useState<AlertRuleType>('MARKET_STRESS_EVENT_DETECTED')
  // Prefilled when opened from a symbol page.
  const [symbol, setSymbol] = useState(params.get('symbol') ?? '')
  const [parameters, setParameters] = useState(parameterTemplate(type))
  const [mutationError, setMutationError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const zh = locale !== 'en'
  const selectedRule = rules.data?.find((rule) => rule.id === editorId) ?? null

  const now = useNow(60_000)
  const shownRows = view === 'rules' ? rules.data?.length : events.data?.length
  const { ref: listRef, removing } = useRemovalFocus<HTMLDivElement>(shownRows ?? 0)

  // The buttons stay focusable while a request runs, so the guard is here.
  const running = useRef(false)
  const mutate = async (run: () => Promise<unknown>) => {
    if (running.current) return
    running.current = true
    setBusy(true); setMutationError(null)
    try { await run(); rules.reload(); events.reload() } catch (error) { setMutationError(error instanceof Error ? error.message : String(error)) } finally { running.current = false; setBusy(false) }
  }
  const create = () => mutate(async () => {
    if (!repo.createAlertRule) throw new Error('UNSUPPORTED: alert mutations unavailable')
    const parsed = parseAlertParameters(type, parameters)
    if (!parsed.ok) throw new Error(parameterProblem(parsed, locale))
    await repo.createAlertRule({ type, enabled: true, symbol: symbol.trim().toUpperCase() || null, venue: null, parameters: parsed.value })
  })
  // Each type reads different keys, so the template follows the type.
  const chooseType = (next: AlertRuleType) => {
    setType(next)
    setParameters(parameterTemplate(next))
    setMutationError(null)
  }

  return <AppShell module={zh ? zhText(locale, '警報') : 'Alerts'} keys={[]} status={[
    { key: zh ? zhText(locale, '規則') : 'Rules', value: String(rules.data?.length ?? DASH) }, { key: zh ? zhText(locale, '已啟用') : 'Enabled', value: String(rules.data?.filter((rule) => rule.enabled).length ?? DASH) },
    { key: zh ? zhText(locale, '已觸發') : 'Triggered', value: view === 'acknowledged' ? DASH : String(events.data?.filter((event) => event.status === 'TRIGGERED').length ?? DASH) }, { key: zh ? zhText(locale, '檢視') : 'View', value: view.toUpperCase() },
  ]}>
    <SnapshotNotice title={zh ? zhText(locale, '警報資料無法更新') : 'Alert data could not be refreshed'} results={[rules, events]} />
    {mutationError ? <ErrorBanner title={zh ? zhText(locale, '警報操作失敗') : 'Alert operation failed'} detail={mutationError} action={<button type="button" className="btn" onClick={() => setMutationError(null)}>{zh ? zhText(locale, '關閉') : 'Dismiss'}</button>} /> : null}
    <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{zh ? zhText(locale, '檢視') : 'View'}</Label>{(['rules','triggered','acknowledged'] as const).map((item) => <Chip key={item} active={view === item} onClick={() => setParams(item === 'rules' ? {} : { view: item }, { replace: true })}>{{ rules: zh ? zhText(locale, '規則') : 'RULES', triggered: zh ? zhText(locale, '已觸發') : 'TRIGGERED', acknowledged: zh ? zhText(locale, '已確認') : 'ACKNOWLEDGED' }[item]}</Chip>)}</div>
    {view === 'rules' ? <div className="flex min-h-0 flex-1"><Panel title={zh ? zhText(locale, '警報規則') : 'Alert Rules'} note={zh ? zhText(locale, '目前支援 7 種警報') : 'Exactly the seven backend-supported types'} className="min-w-0 flex-1 border-r border-rule-2"><div ref={listRef} tabIndex={-1} className="min-h-0 flex-1 overflow-auto"><table className="rt min-w-[842px] w-full"><colgroup>{[44,196,88,78,218,80,46,92].map((width, index) => <col key={index} style={{ width }} />)}</colgroup><thead><tr>{(zh ? [zhText(locale, '開啟'),zhText(locale, '類型'),zhText(locale, '標的'),'交易所',zhText(locale, '參數'),zhText(locale, '最近觸發'),'事件','操作'] : ['On','Type','Symbol','Venue','Parameters','Last Trigger','Events','Actions']).map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{(rules.data ?? []).map((rule) => { const matching = (events.data ?? []).filter((event) => event.ruleId === rule.id); const last = matching.reduce<number | null>((latest, event) => latest === null || event.triggeredAt > latest ? event.triggeredAt : latest, null); return <tr className={selectedRule?.id === rule.id ? 'sel' : ''} key={rule.id}><td><button type="button" role="switch" aria-checked={rule.enabled} aria-label={`${enumLabel(rule.type, locale)} ${rule.symbol ?? ''}`.trim()} className="btn" aria-disabled={busy} onClick={() => mutate(async () => { if (!repo.updateAlertRule) throw new Error('UNSUPPORTED'); await repo.updateAlertRule(rule.id, { enabled: !rule.enabled }) })}>{rule.enabled ? 'ON' : 'OFF'}</button></td><td className="l n" title={rule.type}>{enumLabel(rule.type, locale)}</td><td className="n">{rule.symbol ?? DASH}</td><td>{rule.venue ?? DASH}</td><td className="l n max-w-[260px] truncate" title={JSON.stringify(rule.parameters)}>{JSON.stringify(rule.parameters)}</td><td className="n" title={last === null ? undefined : snapshotStamp(last)}>{compactStamp(last, now)}</td><td className="n">{events.data ? matching.length : DASH}</td><td><button type="button" className="btn" data-removes aria-disabled={busy} aria-label={`${zh ? zhText(locale, '刪除') : 'Delete'} ${enumLabel(rule.type, locale)} ${rule.symbol ?? ''}`.trim()} onClick={(event) => { const button = event.currentTarget; if (!busy && window.confirm(zh ? zhText(locale, '刪除此警報規則？') : 'Delete this alert rule?')) { removing(button); void mutate(async () => { if (!repo.deleteAlertRule) throw new Error('UNSUPPORTED'); await repo.deleteAlertRule(rule.id) }) } }}>{zh ? zhText(locale, '刪除') : 'Delete'}</button></td></tr>})}{rules.data?.length ? null : <EmptyRow colSpan={8} result={rules} empty={zh ? zhText(locale, '尚無警報規則。') : 'No alert rules yet.'} />}</tbody></table></div></Panel><aside className="flex w-[352px] shrink-0 flex-col overflow-auto bg-panel"><div className="ph"><span className="pt">{zh ? zhText(locale, '新增規則') : 'New Rule'}</span></div><div className="flex flex-col gap-3 p-3"><Label htmlFor="rule-type">{zh ? zhText(locale, '類型') : 'Type'}</Label><select id="rule-type" className="q w-full" value={type} onChange={(event) => chooseType(event.target.value as AlertRuleType)}>{TYPES.map((item) => <option key={item} value={item}>{enumLabel(item, locale)}</option>)}</select><Label htmlFor="rule-symbol">{zh ? zhText(locale, '標的（可留空）') : 'Symbol (optional)'}</Label><input id="rule-symbol" className="q w-full !pl-2" value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="SOLUSDT"/><Label htmlFor="rule-parameters">{zh ? zhText(locale, '參數 JSON') : 'Parameters JSON'}</Label><textarea id="rule-parameters" aria-describedby="rule-help" spellCheck={false} className="q h-28 w-full py-2" value={parameters} onChange={(event) => setParameters(event.target.value)}/><button type="button" className="btn pri" aria-disabled={busy} onClick={() => void create()}>{zh ? zhText(locale, '建立規則') : 'Create Rule'}</button><div id="rule-help" className="text-[10px] leading-relaxed text-ink-3">{zh ? zhText(locale, '送出前會檢查必填參數。警報只適用於追蹤中的標的，不會自動下單。') : 'The parameters this type needs are checked before saving. Rules apply only to symbols the backend tracks and never place orders.'}</div></div></aside></div> : <Panel title={view === 'triggered' ? (zh ? zhText(locale, '已觸發事件') : 'Triggered Events') : (zh ? zhText(locale, '已確認事件') : 'Acknowledged Events')} note={`${events.data?.length ?? DASH}`}><div ref={listRef} tabIndex={-1} className="min-h-0 flex-1 overflow-auto"><table className="rt min-w-[858px] w-full"><colgroup>{[108,88,184,86,94,214,84].map((width, index) => <col key={index} style={{ width }} />)}</colgroup><thead><tr>{(zh ? [zhText(locale, '狀態'),zhText(locale, '觸發 (UTC)'),zhText(locale, '類型'),zhText(locale, '標的'),'交易所',zhText(locale, '內容'),zhText(locale, '確認')] : ['Status','Triggered (UTC)','Type','Symbol','Venue','Payload','Acknowledge']).map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{(events.data ?? []).map((event) => <tr key={event.id}><td><Badge variant={event.status === 'TRIGGERED' ? 'b-warn' : 'b-none'}>{enumLabel(event.status, locale)}</Badge></td><td className="n" title={snapshotStamp(event.triggeredAt)}>{utcStamp(event.triggeredAt)}</td><td className="n" title={event.type}>{enumLabel(event.type, locale)}</td><td className="n">{event.symbol ?? DASH}</td><td>{event.venue ?? DASH}</td><td className="n max-w-[300px] truncate" title={JSON.stringify(event.payload)}>{JSON.stringify(event.payload)}</td><td>{event.status === 'TRIGGERED' ? <button type="button" className="btn" data-removes aria-disabled={busy} aria-label={`${zh ? zhText(locale, '確認') : 'Acknowledge'} ${enumLabel(event.type, locale)} ${event.symbol ?? ''}`.trim()} onClick={(press) => { if (busy) return; removing(press.currentTarget); void mutate(async () => { if (!repo.acknowledgeAlert) throw new Error('UNSUPPORTED'); await repo.acknowledgeAlert(event.id) }) }}>{zh ? zhText(locale, '確認') : 'Acknowledge'}</button> : DASH}</td></tr>)}{events.data?.length ? null : <EmptyRow colSpan={7} result={events} empty={view === 'triggered' ? (zh ? zhText(locale, '沒有待確認的警報。') : 'No alerts are waiting for acknowledgement.') : (zh ? zhText(locale, '沒有已確認的警報。') : 'No acknowledged alerts.')} />}</tbody></table></div></Panel>}
  </AppShell>
}
