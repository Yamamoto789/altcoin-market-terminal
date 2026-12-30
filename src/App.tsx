import { Suspense, lazy } from 'react'
import { useAppData } from '@/data/app-state'
import { useDataSource, useRepository } from '@/data/repository'
import { Navigate, Route, Routes, useParams, useSearchParams } from 'react-router-dom'
import { useI18n } from '@/i18n'

// Route-level splitting keeps the charting libraries out of the first paint:
// Overview loads Recharts, Symbol Detail loads Lightweight Charts, and the
// reserved modules load neither.
const PublicBooksPage = lazy(() => import('@/pages/PublicBooksPage'))
const PublicBoard = lazy(() => import('@/pages/PublicBoard'))
const OverviewPage = lazy(() => import('@/pages/OverviewPage'))
const RotationPage = lazy(() => import('@/pages/RotationPage'))
const SymbolDetailPage = lazy(() => import('@/pages/SymbolDetailPage'))
const MarketMapPage = lazy(() => import('@/pages/MarketMapPage'))
const ArbitragePage = lazy(() => import('@/pages/ArbitragePage'))
const WatchlistPage = lazy(() => import('@/pages/WatchlistPage'))
const MarketStructurePage = lazy(() => import('@/pages/MarketStructurePage'))
const EventArchivePage = lazy(() => import('@/pages/EventArchivePage'))
const BasisPage = lazy(() => import('@/pages/BasisPage'))
const FundingPage = lazy(() => import('@/pages/FundingPage'))
const OpportunityDetailPage = lazy(() => import('@/pages/OpportunityDetailPage'))
const AlertsPage = lazy(() => import('@/pages/AlertsPage'))
const VenueHealthPage = lazy(() => import('@/pages/VenueHealthPage'))
const OperationsPage = lazy(() => import('@/pages/OperationsPage'))

function RouteFallback() {
  const { t } = useI18n()
  return (
    <div role="status" className="flex h-full items-center justify-center bg-bg">
      <span className="n text-[10.5px] text-ink-3">{t('shell.loadingModule')}</span>
    </div>
  )
}

function SymbolRoute() {
  const { symbol = '' } = useParams()
  const repo = useRepository()
  const [params] = useSearchParams()
  const { event } = useAppData()
  if (repo.tape && !params.get('event') && (!event || !repo.hasDetail?.(symbol))) {
    return <PublicBoard view="symbol" />
  }
  return <SymbolDetailPage />
}

export default function App() {
  const { event } = useAppData()
  const [params] = useSearchParams()
  const direct = useDataSource() === 'public'
  const current = direct && !event && !params.get('event')
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Navigate to="/overview" replace />} />
        <Route path="/overview" element={<OverviewPage />} />
        <Route path="/rotation" element={current ? <PublicBoard view="rotation" /> : <RotationPage />} />
        <Route path="/symbol/:symbol" element={<SymbolRoute />} />
        <Route path="/map" element={current ? <PublicBoard view="map" /> : <MarketMapPage />} />
        {direct && <Route path="/books" element={<PublicBooksPage />} />}
        {!direct && <>
        <Route path="/market-structure" element={<MarketStructurePage />} />
        <Route path="/arbitrage" element={<Navigate to="/arbitrage/cross-exchange" replace />} />
        <Route path="/arbitrage/:kind/:id" element={<OpportunityDetailPage />} />
        <Route path="/arbitrage/:tab" element={<ArbitragePage />} />
        <Route path="/basis" element={<BasisPage />} />
        <Route path="/funding" element={<FundingPage />} />
        <Route path="/relative-value" element={<Navigate to="/basis" replace />} />
        <Route path="/alerts" element={<AlertsPage />} />
        <Route path="/alerts/rules/:id" element={<AlertsPage />} />
        <Route path="/venues" element={<VenueHealthPage />} />
        <Route path="/operations" element={<OperationsPage />} />
        </>}
        <Route path="/watchlist" element={direct ? <PublicBoard view="watchlist" /> : <WatchlistPage />} />
        <Route path="/events" element={<EventArchivePage />} />
        <Route path="*" element={<Navigate to="/overview" replace />} />
      </Routes>
    </Suspense>
  )
}
