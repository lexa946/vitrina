import { buildPages, filename } from './scripts/seo'
import { pages as publicPages } from './src/seo'
import { route } from './src/routes'
import { readFile } from 'node:fs/promises'
import { defineConfig, type Connect } from 'vite'

const pages = ['index.html', 'pricing.html', '404.html']

// Vite runs post hooks after resolving static files and before serving HTML.
function missingPage(middlewares: Connect.Server, file: string, preview = false) {
  middlewares.use((req, res, next) => {
    const path = req.url?.split('?')[0]
    if (path === '/admin') {
      const deny = () => readFile(file).then(html => {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end(html)
      }, next)
      if (process.env.VITE_CABINET_TEST !== '1') { void deny(); return }
      const target = process.env.CABINET_PROXY_TARGET ?? 'http://127.0.0.1:5181'
      void fetch(target + '/admin', { headers: { cookie: req.headers.cookie ?? '',
        'sec-fetch-site': String(req.headers['sec-fetch-site'] ?? '') }, redirect: 'error' }).then(response => {
        if (response.headers.get('x-accel-redirect') !== '/index.html') return deny()
        req.url = '/index.html'
        res.setHeader('Cache-Control', 'no-store')
        next()
      }, next)
      return
    }
    if (path === '/pricing.html') {
      res.writeHead(308, { Location: req.url!.replace(path, '/pricing') })
      res.end()
      return
    }
    if (preview && path && publicPages.has(path)) req.url = '/' + filename(path)
    else if (path && path !== '/' && route(path)) req.url = req.url?.replace(path, '/index.html')
    next()
  })
  return () => {
    middlewares.use((req, res, next) => {
      const path = req.url?.split('?')[0]
      if (req.method === 'GET' && req.headers.accept?.includes('text/html')
        && !pages.some(page => path === '/' + page) && !path?.startsWith('/api/')) {
        readFile(file).then(html => {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
          res.end(html)
        }, next)
        return
      }
      next()
    })
  }
}

export default defineConfig({
  appType: 'mpa',
  plugins: [{
    name: 'missing-page',
    async writeBundle(options, bundle) {
      const logo = Object.keys(bundle).find(file => /\/skrinpak-logo-.*\.svg$/.test(file))
      if (!logo) throw new Error('Missing Skrinpak logo')
      await buildPages(options.dir!, process.env.VITE_CABINET_ORIGIN || process.env.SKRINPAK_ORIGIN || 'https://skrinpak.ru', '/' + logo)
    },
    configureServer: server => missingPage(server.middlewares, '404.html'),
    configurePreviewServer: server => missingPage(server.middlewares, 'dist/404.html', true),
  }],
  build: {
    assetsInlineLimit: 0,
    rollupOptions: { input: pages },
  },
  server: process.env.VITE_CABINET_TEST === '1' ? {
    host: 'localhost', port: 5180, strictPort: true,
    // Docker Desktop may not forward file events from Windows bind mounts.
    watch: { interval: 1000, binaryInterval: 1000 },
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
