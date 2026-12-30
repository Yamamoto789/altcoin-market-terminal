import { useNavigate } from 'react-router-dom'
import { Badge, EmptyState } from '@/components/primitives'
import { RetryButton } from '@/components/SnapshotNotice'
import type { EventScope } from '@/data/hooks'
import { utcFull } from '@/design/format'
import { useI18n } from '@/i18n'

/** Marks an archived event so its figures are never read as the current market. */
export function HistoricalEventRibbon({ scope, onReturn }: { scope: EventScope; onReturn: () => void }) {
  const { t } = useI18n()
  const { event, historical } = scope
  if (!historical || !event) return null
  return (
    <div className="flex shrink-0 items-center gap-[11px] border-b border-rule-2 bg-[#0a1620] px-3 py-[7px] compact:flex-wrap">
      <Badge variant="b-load">{t('scope.historical')}</Badge>
      <span className="n text-[10.5px] text-ink">{event.id}</span>
      <span className="n text-[10px] text-ink-2">
        {utcFull(event.startedAt)} → {utcFull(event.closedAt)} UTC
      </span>
      <span className="text-[10px] text-ink-3">{t('scope.historicalBody')}</span>
      <button type="button" className="btn ml-auto" onClick={onReturn}>
        {t('scope.returnToCurrent')}
      </button>
    </div>
  )
}

/** A pinned event that is not on screen: loading, missing, or failed to load. */
export function EventScopeFallback({ scope, onReturn }: { scope: EventScope; onReturn: () => void }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  if (scope.loading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Badge variant="b-load">{t('scope.loading')}</Badge>
      </div>
    )
  }
  return (
    <EmptyState
      icon="event"
      title={scope.notFound ? t('scope.notFoundTitle') : t('scope.errorTitle')}
      body={scope.notFound ? t('scope.notFoundBody') : scope.error?.message}
      actions={
        <>
          {scope.notFound ? null : <RetryButton busy={false} onClick={scope.reload} />}
          <button type="button" className="btn" onClick={() => navigate('/events')}>
            {t('scope.openArchive')}
          </button>
          <button type="button" className="btn" onClick={onReturn}>
            {t('scope.returnToCurrent')}
          </button>
        </>
      }
    />
  )
}
