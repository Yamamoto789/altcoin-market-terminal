import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

// Self-hosted, no CDN at runtime.
import '@fontsource/ibm-plex-sans/400.css'
import '@fontsource/ibm-plex-sans/500.css'
import '@fontsource/ibm-plex-sans/600.css'
import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import './index.css'

import App from './App'
import { RepositoryProvider } from './data/repository'
import { TooltipProvider } from './components/ui/tooltip'
import { LiveRotationRepository } from './data/live-repository'
import { AppDataProvider } from './data/app-state'
import { WatchlistProvider } from './data/watchlist'
import { resolveDataSource } from './data/source'
import { I18nProvider } from './i18n'

// Live is the default. The mock is loaded only when explicitly requested, so
// its figures are not even part of the bundle a live session downloads.
const source = resolveDataSource(import.meta.env.VITE_DATA_SOURCE)
const repository = source === 'mock'
  ? (await import('@contracts/mock-repository')).mockRepository
  : new LiveRotationRepository({ baseUrl: import.meta.env.VITE_API_BASE_URL || '/api' })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RepositoryProvider repository={repository} source={source}>
      <AppDataProvider>
        <WatchlistProvider>
          <I18nProvider>
            <TooltipProvider>
              <BrowserRouter>
                <App />
              </BrowserRouter>
            </TooltipProvider>
          </I18nProvider>
        </WatchlistProvider>
      </AppDataProvider>
    </RepositoryProvider>
  </StrictMode>,
)
