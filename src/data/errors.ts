/** A failed backend request, carrying the machine-readable code when one was sent. */
export class ApiError extends Error {
  readonly code: string
  readonly status: number | null

  constructor(message: string, code: string, status: number | null = null) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

export function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

/**
 * The backend answered and said the thing does not exist. Everything else —
 * timeouts, 5xx, a dead connection — says nothing about whether it exists.
 */
export function isNotFound(error: Error | null | undefined): boolean {
  if (!error) return false
  // `HTTP_404` is a missing route, i.e. a backend mismatch, not a missing record.
  if (error instanceof ApiError) return error.status === 404 && !error.code.startsWith('HTTP_')
  return error.message.startsWith('SYMBOL_NOT_IN_EVENT') || error.message.startsWith('NOT_FOUND')
}
