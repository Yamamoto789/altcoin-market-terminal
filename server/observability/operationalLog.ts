const sensitiveKey = /(authorization|cookie|credential|password|private.?key|secret|token|api.?key)/i

function safeValue(value: unknown, key = ''): unknown {
  if (sensitiveKey.test(key)) return '[REDACTED]'
  if (Array.isArray(value)) return value.map((item) => safeValue(item))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, childValue]) => [childKey, safeValue(childValue, childKey)]))
  }
  if (typeof value === 'string') return value
    .replace(/((?:api[_-]?key|token|secret|password|authorization)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/(bearer\s+)\S+/gi, '$1[REDACTED]')
    .slice(0, 1_000)
  return value
}

export interface OperationalLogRecord {
  at: string
  level: 'INFO' | 'WARN' | 'ERROR'
  event: string
  fields: Record<string, unknown>
}

export function operationalRecord(
  level: OperationalLogRecord['level'],
  event: string,
  fields: Record<string, unknown> = {},
  now = Date.now(),
): OperationalLogRecord {
  return { at: new Date(now).toISOString(), level, event, fields: safeValue(fields) as Record<string, unknown> }
}

export function operationalLog(
  level: OperationalLogRecord['level'],
  event: string,
  fields: Record<string, unknown> = {},
): void {
  const line = JSON.stringify(operationalRecord(level, event, fields))
  if (level === 'ERROR') console.error(line)
  else if (level === 'WARN') console.warn(line)
  else console.log(line)
}
