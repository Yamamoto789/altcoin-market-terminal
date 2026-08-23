import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // The data contract lives OUTSIDE src on purpose: a component cannot
      // reach around it without going through this alias.
      '@contracts': fileURLToPath(new URL('./handoff', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    strictPort: false,
    proxy: { '/api': { target: process.env.VITE_PROXY_TARGET ?? 'http://127.0.0.1:8787', changeOrigin: true } },
  },
})
