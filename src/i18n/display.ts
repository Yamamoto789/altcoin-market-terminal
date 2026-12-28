import type { Locale } from './index'

const EN: Record<string, string> = {
  RISK_REBUILD: 'Risk Rebuild', SHORT_COVERING: 'Short Covering', LEVERAGED_CHASE: 'Leveraged Chase', FAILED_RECOVERY: 'Failed Recovery', NEUTRAL: 'Neutral', INCOMPLETE: 'Incomplete',
  THEORETICAL: 'Theoretical', ACTIONABLE: 'Actionable', FRESH: 'Fresh', STALE: 'Stale', MISSING: 'Missing', PARTIAL: 'Partial', FUTURE_TIMESTAMP: 'Future Timestamp', UNSUPPORTED: 'Unsupported',
  GOOD: 'Good', DEGRADED: 'Degraded', UNAVAILABLE: 'Unavailable', UNUSABLE: 'Unusable', ACTIVE: 'Active', INACTIVE: 'Inactive', CLOSED: 'Closed', CONNECTED: 'Connected', DISCONNECTED: 'Disconnected',
  ERROR: 'Error', LOADING: 'Loading', UNKNOWN: 'Unknown', ACTIVE_EVENT: 'Active Event', HISTORICAL_EVENT: 'Historical Event', INITIALIZING: 'Initializing', HEALTHY: 'Healthy', EMPTY: 'Empty', AVAILABLE: 'Available',
  TRIGGERED: 'Triggered', ACKNOWLEDGED: 'Acknowledged', PRESENT: 'Present', ABSENT: 'Absent', RUNNING: 'Running', SHUTTING_DOWN: 'Shutting Down', STOPPED: 'Stopped', ALIGNED: 'Aligned', MISMATCH: 'Window Mismatch',
  MARKET_STRESS_EVENT_DETECTED: 'Market Stress Event Detected', SYMBOL_CROSSES_EMA200: 'Symbol Crosses EMA200', SYMBOL_RECOVERY_THRESHOLD: 'Symbol Recovery Threshold', WATCHLIST_CONDITION: 'Watchlist Condition', FUNDING_EXTREME: 'Funding Extreme', OI_REGIME_CHANGE: 'OI Regime Change', CROSS_EXCHANGE_OPPORTUNITY: 'Cross-Exchange Opportunity',
}

const ZH_TW: Record<string, string> = {
  RISK_REBUILD: '重新建倉', SHORT_COVERING: '空頭回補', LEVERAGED_CHASE: '槓桿追價', FAILED_RECOVERY: '反彈失敗', NEUTRAL: '中性', INCOMPLETE: '資料不足',
  THEORETICAL: '理論機會', ACTIONABLE: '符合執行條件', FRESH: '資料即時', STALE: '資料過期', MISSING: '缺少資料', PARTIAL: '部分資料', FUTURE_TIMESTAMP: '時間戳超前', UNSUPPORTED: '不支援',
  GOOD: '良好', DEGRADED: '部分異常', UNAVAILABLE: '無法取得', UNUSABLE: '不可用', ACTIVE: '進行中', INACTIVE: '未觸發', CLOSED: '已結束', CONNECTED: '已連線', DISCONNECTED: '已斷線',
  ERROR: '錯誤', LOADING: '載入中', UNKNOWN: '未知', ACTIVE_EVENT: '當前事件', HISTORICAL_EVENT: '歷史事件', INITIALIZING: '初始化中', HEALTHY: '正常', EMPTY: '無資料', AVAILABLE: '可用',
  TRIGGERED: '已觸發', ACKNOWLEDGED: '已確認', PRESENT: '有資料', ABSENT: '無資料', RUNNING: '運作中', SHUTTING_DOWN: '關閉中', STOPPED: '已停止', ALIGNED: '週期一致', MISMATCH: '週期不一致',
  MARKET_STRESS_EVENT_DETECTED: '偵測到去槓桿事件', SYMBOL_CROSSES_EMA200: '標的穿越 EMA200', SYMBOL_RECOVERY_THRESHOLD: '收復率達到門檻', WATCHLIST_CONDITION: '自選清單變動', FUNDING_EXTREME: '資金費率達極端值', OI_REGIME_CHANGE: '未平倉量大幅變動', CROSS_EXCHANGE_OPPORTUNITY: '跨所套利機會',
}

const ZH_CN: Record<string, string> = {
  RISK_REBUILD: '重新建仓', SHORT_COVERING: '空头回补', LEVERAGED_CHASE: '杠杆追多', FAILED_RECOVERY: '反弹失败', NEUTRAL: '中性', INCOMPLETE: '数据不足',
  THEORETICAL: '理论机会', ACTIONABLE: '符合执行条件', FRESH: '数据实时', STALE: '数据过期', MISSING: '缺少数据', PARTIAL: '部分数据', FUTURE_TIMESTAMP: '时间戳超前', UNSUPPORTED: '不支持',
  GOOD: '良好', DEGRADED: '部分异常', UNAVAILABLE: '无法获取', UNUSABLE: '不可用', ACTIVE: '进行中', INACTIVE: '未触发', CLOSED: '已结束', CONNECTED: '已连接', DISCONNECTED: '已断开',
  ERROR: '错误', LOADING: '加载中', UNKNOWN: '未知', ACTIVE_EVENT: '当前事件', HISTORICAL_EVENT: '历史事件', INITIALIZING: '初始化中', HEALTHY: '正常', EMPTY: '无数据', AVAILABLE: '可用',
  TRIGGERED: '已触发', ACKNOWLEDGED: '已确认', PRESENT: '有数据', ABSENT: '无数据', RUNNING: '运行中', SHUTTING_DOWN: '正在关闭', STOPPED: '已停止', ALIGNED: '周期一致', MISMATCH: '周期不一致',
  MARKET_STRESS_EVENT_DETECTED: '检测到去杠杆事件', SYMBOL_CROSSES_EMA200: '标的穿越 EMA200', SYMBOL_RECOVERY_THRESHOLD: '收复率达到阈值', WATCHLIST_CONDITION: '自选列表变动', FUNDING_EXTREME: '资金费率达极端值', OI_REGIME_CHANGE: '持仓量大幅变动', CROSS_EXCHANGE_OPPORTUNITY: '跨所套利机会',
}

export const ENUM_LABELS: Record<Locale, Record<string, string>> = { en: EN, 'zh-TW': ZH_TW, 'zh-CN': ZH_CN }

export function enumLabel(value: string, locale: Locale): string {
  return ENUM_LABELS[locale][value] ?? value.replaceAll('_', ' ')
}
