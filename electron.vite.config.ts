import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts') },
        // Native module: must stay a runtime require so its prebuilt .node
        // loader resolves from node_modules instead of being inlined.
        external: ['uiohook-napi']
      }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/preload/index.ts') }
      }
    }
  },
  renderer: {
    plugins: [
      react(),
      {
        // The ws://localhost:* connect-src exists only for Vite HMR; strip it
        // from the CSP in production builds.
        name: 'strip-dev-csp',
        apply: 'build',
        transformIndexHtml(html: string) {
          return html.replace(' ws://localhost:*', '')
        }
      }
    ]
  }
})
