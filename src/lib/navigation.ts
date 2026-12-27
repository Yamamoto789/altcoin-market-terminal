import { useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

/**
 * Back to the page the user actually came from, with its filters intact. A
 * directly opened link has no such page, so it goes to `fallback` instead of
 * leaving the app.
 */
export function useBack(fallback: string): () => void {
  const navigate = useNavigate()
  const { key } = useLocation()
  return useCallback(() => {
    if (key === 'default') navigate(fallback, { replace: true })
    else navigate(-1)
  }, [key, navigate, fallback])
}

/** Symbol link that keeps the event being inspected; omit it for the active event. */
export function symbolPath(symbol: string, from: string, historicalEventId?: string | null): string {
  const params = new URLSearchParams({ from })
  if (historicalEventId) params.set('event', historicalEventId)
  return `/symbol/${encodeURIComponent(symbol)}?${params}`
}
