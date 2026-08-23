import { Suspense, lazy } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useI18n } from '@/i18n'

// Route-level splitting keeps the charting libraries out of the first paint:
// Overview loads Recharts, Symbol Detail loads Lightweight Charts, and the
// reserved modules load neither.
const OverviewPage = lazy(() => import('@/pages/OverviewPage'))
const RotationPage = lazy(() => import('@/pages/RotationPage'))
const SymbolDetailPage = lazy(() => import('@/pages/SymbolDetailPage'))
const MarketMapPage = lazy(() => import('@/pages/MarketMapPage'))
const ArbitragePage = lazy(() => import('@/pages/ArbitragePage'))
const WatchlistPage = lazy(() => import('@/pages/WatchlistPage'))
const ReservedPage = lazy(() => import('@/pages/ReservedPage'))

function RouteFallback() {
  const { t } = useI18n()
  return (
    <div className="flex h-full items-center justify-center bg-bg">
      <span className="n text-[10.5px] text-ink-3">{t('shell.loadingModule')}</span>
    </div>
  )
}

export default function App() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Navigate to="/overview" replace />} />
        <Route path="/overview" element={<OverviewPage />} />
        <Route path="/rotation" element={<RotationPage />} />
        <Route path="/symbol/:symbol" element={<SymbolDetailPage />} />
        <Route path="/map" element={<MarketMapPage />} />
        <Route path="/arbitrage" element={<Navigate to="/arbitrage/cross-exchange" replace />} />
        <Route path="/arbitrage/:tab" element={<ArbitragePage />} />
        <Route path="/relative-value" element={<ReservedPage module="relative-value" />} />
        <Route path="/alerts" element={<ReservedPage module="alerts" />} />
        <Route path="/watchlist" element={<WatchlistPage />} />
        <Route path="*" element={<Navigate to="/overview" replace />} />
      </Routes>
    </Suspense>
  )
}
