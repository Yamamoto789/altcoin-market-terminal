import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig(({ mode }) => {
  // Follow the same settings the API process uses, so moving API_PORT does not
  // leave the frontend proxying to a port nobody is listening on.
  const env = loadEnv(mode, root, ['VITE_PROXY_TARGET', 'API_PORT'])
  const proxy = {
    '/api': { target: env.VITE_PROXY_TARGET || `http://127.0.0.1:${env.API_PORT || 8787}`, changeOrigin: true },
  }
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
        // The data contract lives OUTSIDE src on purpose: a component cannot
        // reach around it without going through this alias.
        '@contracts': fileURLToPath(new URL('./handoff', import.meta.url)),
      },
    },
    server: { port: 5173, strictPort: false, proxy },
    // Live is the default data source, so a previewed build needs the API too.
    preview: { proxy },
  }
})
