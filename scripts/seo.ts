import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homeSchema, metadata, pages } from '../src/seo'
import { Home } from '../src/screens/home'
import { SiteFooter } from '../src/screens/site-footer'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

function renderHome(logo: string) {
  const noop = () => {}
  return renderToStaticMarkup(createElement('div', { className: 'guest-template-layout' },
    createElement('header', { className: 'topbar' },
      createElement('a', { className: 'brand', href: '/' }, createElement('img', { src: logo, alt: 'СкринПак' }))),
    createElement(Home, { disabled: true, canRestore: false, start: noop, restore: noop,
      tryDemo: noop, removeDraft: noop }),
    createElement(SiteFooter, { logo, disabled: false, openTemplates: noop })))
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
export const filename = (path: string) => '_pages' + (path === '/' ? '/home' : path) + '.html'

export async function buildPages(dir: string, address: string, logo: string) {
  const origin = new URL(address).origin
  await copyFile('assets/templates/clean/catalog.png', join(dir, 'skrinpak-preview.png'))
  const shell = (await readFile(join(dir, 'index.html'), 'utf8'))
    .replace('<html ', '<html data-origin="' + escape(origin) + '" ')
    .replace(/<meta name="description"[^>]*>/, '')
  await mkdir(join(dir, '_pages/templates'), { recursive: true })
  const urls = []
  for (const [path, page] of pages) {
    const { title, tags, canonical } = metadata(path, origin)
    const head = ['<title>' + escape(title) + '</title>',
      '<link rel="canonical" href="' + escape(canonical!) + '">']
    for (const [key, value] of Object.entries(tags)) {
      const attr = key.startsWith('og:') ? 'property' : 'name'
      head.push('<meta ' + attr + '="' + key + '" content="' + escape(value) + '">')
    }
    if (path === '/') {
      const probe = '/preview-test.html'
      const probeHead = head.join('\n').replaceAll('"' + escape(origin) + '/"', '"' + escape(origin) + probe + '"')
      await writeFile(join(dir, probe), `<!doctype html><html lang="ru"><head>
<meta charset="utf-8"><meta name="robots" content="noindex">
${probeHead}
</head><body><h1>Проверка превью СкринПак</h1><a href="/">Открыть редактор</a></body></html>`)
    }
    const links = [...pages].filter(([href]) => href !== path && (path === '/templates' || !href.startsWith('/templates/')))
      .map(([href, item]) => '<a href="' + href + '">' + escape(item.heading) + '</a>').join(' · ')
    if (path === '/') head.push('<script id="home-schema" type="application/ld+json">' + homeSchema(origin) + '</script>')
    const body = path === '/' ? renderHome(logo) :
      '<main><h1>' + escape(page.heading) + '</h1><p>' + escape(page.description) + '</p><nav>' + links + '</nav></main>'
    const html = shell.replace(/<title>.*?<\/title>/, head.join('\n    ')).replace('id="root"></div>', 'id="root">' + body + '</div>')
    await writeFile(join(dir, filename(path)), html)
    urls.push('<url><loc>' + escape(canonical!) + '</loc></url>')
  }
  await writeFile(join(dir, 'index.html'), shell.replace('<title>', '<meta name="robots" content="noindex"><title>'))
  await writeFile(join(dir, 'robots.txt'), 'User-agent: *\nAllow: /\nSitemap: ' + origin + '/sitemap.xml\n')
  await writeFile(join(dir, 'sitemap.xml'), '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.join('\n') + '\n</urlset>')
}
