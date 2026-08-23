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
import { mockRepository } from '@contracts/mock-repository'
import { LiveRotationRepository } from './data/live-repository'
import { AppDataProvider } from './data/app-state'
import { I18nProvider } from './i18n'

const repository = import.meta.env.VITE_DATA_SOURCE === 'live'
  ? new LiveRotationRepository({ baseUrl: import.meta.env.VITE_API_BASE_URL ?? '/api' })
  : mockRepository

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RepositoryProvider repository={repository}>
      <AppDataProvider>
        <I18nProvider>
          <TooltipProvider>
            <BrowserRouter>
              <App />
            </BrowserRouter>
          </TooltipProvider>
        </I18nProvider>
      </AppDataProvider>
    </RepositoryProvider>
  </StrictMode>,
)
