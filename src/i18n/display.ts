import type { Locale } from './index'

const EN: Record<string, string> = {
  RISK_REBUILD: 'Risk Rebuild', SHORT_COVERING: 'Short Covering', LEVERAGED_CHASE: 'Leveraged Chase', FAILED_RECOVERY: 'Failed Recovery', NEUTRAL: 'Neutral', INCOMPLETE: 'Incomplete',
  THEORETICAL: 'Theoretical', ACTIONABLE: 'Actionable', FRESH: 'Fresh', STALE: 'Stale', MISSING: 'Missing', PARTIAL: 'Partial', FUTURE_TIMESTAMP: 'Future Timestamp', UNSUPPORTED: 'Unsupported',
  GOOD: 'Good', DEGRADED: 'Degraded', UNAVAILABLE: 'Unavailable', UNUSABLE: 'Unusable', ACTIVE: 'Active', CLOSED: 'Closed', CONNECTED: 'Connected', DISCONNECTED: 'Disconnected',
  ERROR: 'Error', LOADING: 'Loading', UNKNOWN: 'Unknown', ACTIVE_EVENT: 'Active Event', HISTORICAL_EVENT: 'Historical Event', INITIALIZING: 'Initializing', HEALTHY: 'Healthy', EMPTY: 'Empty', AVAILABLE: 'Available',
  TRIGGERED: 'Triggered', ACKNOWLEDGED: 'Acknowledged', PRESENT: 'Present', ABSENT: 'Absent', RUNNING: 'Running', SHUTTING_DOWN: 'Shutting Down', STOPPED: 'Stopped', ALIGNED: 'Aligned', MISMATCH: 'Window Mismatch',
  MARKET_STRESS_EVENT_DETECTED: 'Market Stress Event Detected', SYMBOL_CROSSES_EMA200: 'Symbol Crosses EMA200', SYMBOL_RECOVERY_THRESHOLD: 'Symbol Recovery Threshold', WATCHLIST_CONDITION: 'Watchlist Condition', FUNDING_EXTREME: 'Funding Extreme', OI_REGIME_CHANGE: 'OI Regime Change', CROSS_EXCHANGE_OPPORTUNITY: 'Cross-Exchange Opportunity',
}

const ZH: Record<string, string> = {
  RISK_REBUILD: '風險重建', SHORT_COVERING: '空頭回補', LEVERAGED_CHASE: '槓桿追價', FAILED_RECOVERY: '恢復失敗', NEUTRAL: '中性', INCOMPLETE: '資料不完整',
  THEORETICAL: '理論機會', ACTIONABLE: '可執行條件成立', FRESH: '資料即時', STALE: '資料過時', MISSING: '缺失', PARTIAL: '部分資料', FUTURE_TIMESTAMP: '未來時間戳', UNSUPPORTED: '不支援',
  GOOD: '良好', DEGRADED: '降級', UNAVAILABLE: '無法使用', UNUSABLE: '不可使用', ACTIVE: '活動中', CLOSED: '已關閉', CONNECTED: '已連線', DISCONNECTED: '已中斷',
  ERROR: '錯誤', LOADING: '載入中', UNKNOWN: '未知', ACTIVE_EVENT: '活動事件', HISTORICAL_EVENT: '歷史事件', INITIALIZING: '初始化中', HEALTHY: '正常', EMPTY: '無資料', AVAILABLE: '可用',
  TRIGGERED: '已觸發', ACKNOWLEDGED: '已確認', PRESENT: '已提供', ABSENT: '未提供', RUNNING: '運行中', SHUTTING_DOWN: '關閉中', STOPPED: '已停止', ALIGNED: '時間對齊', MISMATCH: '週期不一致',
  MARKET_STRESS_EVENT_DETECTED: '偵測到市場壓力事件', SYMBOL_CROSSES_EMA200: '標的穿越 EMA200', SYMBOL_RECOVERY_THRESHOLD: '標的恢復門檻', WATCHLIST_CONDITION: '自選清單條件', FUNDING_EXTREME: '極端資金費率', OI_REGIME_CHANGE: 'OI 狀態變化', CROSS_EXCHANGE_OPPORTUNITY: '跨交易所機會',
}

export function enumLabel(value: string, locale: Locale): string {
  return (locale === 'zh-TW' ? ZH : EN)[value] ?? value.replaceAll('_', ' ')
}
