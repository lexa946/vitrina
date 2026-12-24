import assert from 'node:assert/strict'

const [, , target, expected = 'https://skrinpak.ru'] = process.argv
assert(target, 'Usage: node scripts/check-seo.mjs http://127.0.0.1:8905 https://skrinpak.ru')
const origin = new URL(expected).origin
assert(origin.startsWith('https://'), 'Expected public HTTPS origin')

async function get(path, status = 200) {
  const response = await fetch(new URL(path, target), { redirect: 'manual' })
  assert.equal(response.status, status, path)
  return response
}

const robots = await (await get('/robots.txt')).text()
assert(robots.includes('Sitemap: ' + origin + '/sitemap.xml'), robots)
assert(!/^Disallow:\s*\//im.test(robots))
const sitemap = await (await get('/sitemap.xml')).text()
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1])
assert.equal(new Set(urls).size, urls.length)
for (const path of ['/', '/templates', '/pricing', '/help', '/requirements']) assert(urls.includes(origin + path), path)
const titles = new Set()
for (const url of urls) {
  const { pathname } = new URL(url)
  assert.equal(url, origin + pathname)
  const response = await get(pathname)
  assert(!response.headers.get('x-robots-tag')?.includes('noindex'))
  const html = await response.text()
  assert(!html.includes('noindex'), url)
  assert.equal(html.match(/<h1\b/g)?.length, 1, url)
  assert.equal(html.match(/rel="canonical"/g)?.length, 1, url)
  assert(html.includes('rel="canonical" href="' + url + '"'), url)
  assert(html.includes('property="og:url" content="' + url + '"'), url)
  assert.match(html, /name="description" content="[^"]+"/)
  const title = html.match(/<title>([^<]+)<\/title>/)?.[1]
  assert(title && !titles.has(title), url)
  titles.add(title)
  if (pathname !== '/') continue
  assert(html.includes('<details>'))
  const schema = JSON.parse(html.match(/type="application\/ld\+json">([^<]+)<\/script>/)[1])
  for (const type of ['Organization', 'SoftwareApplication']) {
    assert(schema['@graph'].some(item => item['@type'] === type && item.url === url))
  }
  for (const [, path] of html.matchAll(/<a [^>]*href="(\/[^"#]*)/g)) assert(urls.includes(origin + path), path)
  const assets = new Set([...html.matchAll(/(?:src|href)="(\/(?:home|assets)\/[^"]+)"/g)].map(m => m[1]))
  assets.add('/skrinpak-card.jpg')
  for (const path of assets) {
    const asset = await get(path)
    assert(!asset.headers.get('content-type')?.includes('text/html'), path)
    assert((await asset.arrayBuffer()).byteLength > 0, path)
  }
  console.log(assets.size, 'homepage assets OK')
}
for (const path of ['/editor', '/account', '/projects', '/preview', '/upload']) {
  assert(!urls.includes(origin + path))
  assert.match(await (await get(path)).text(), /name="robots" content="noindex"/)
}
await get('/_pages/home.html', 404)
await get('/templates/missing-template', 404)
await get('/missing-page', 404)
assert.equal((await get('/pricing.html', 308)).headers.get('location'), '/pricing')
console.log(urls.length, 'public pages OK', origin)
