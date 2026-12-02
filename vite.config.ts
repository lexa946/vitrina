import { defineConfig } from 'vite'

export default defineConfig({
  build: { assetsInlineLimit: 0 },
  server: process.env.VITE_CABINET_TEST === '1' ? {
    host: 'localhost', port: 5180, strictPort: true,
    proxy: { '/api/v1': { target: process.env.CABINET_PROXY_TARGET ?? 'http://127.0.0.1:5181' } },
  } : undefined,
  preview: {
    headers: {
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self'; connect-src 'self'; img-src 'self' blob:; form-action 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  },
})
