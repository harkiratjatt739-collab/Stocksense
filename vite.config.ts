import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { attachYahooMiddleware } from './server/yahooHandler.mjs'

function yahooApiPlugin(): Plugin {
  return {
    name: 'yahoo-finance-api-proxy',
    configureServer(server) {
      attachYahooMiddleware(server.middlewares)
    },
    configurePreviewServer(server) {
      attachYahooMiddleware(server.middlewares)
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    yahooApiPlugin(),
  ],
})
