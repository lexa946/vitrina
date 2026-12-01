import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { create } from 'fontkit'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root))
const layout = JSON.parse(read('assets/templates/layout.json'))
const rules = JSON.parse(read('assets/templates/render-v1.json'))
const assert = (condition, message) => { if (!condition) throw Error(message) }
const check = (n, min, max) => Number.isFinite(n) && n >= min && n <= max
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const dimensions = { width: 1080, height: 1920 }
const layers = ['gradient', 'decoration', 'sourceScreen', 'phoneFrame', 'callout', 'text']
assert(same(layout.baseCanvasPx, { width: 270, height: 480 }), 'Неверный базовый холст')
assert(same(layout.exportCanvasPx, dimensions) && same(layout.sourceScreenPx, dimensions), 'Неверный размер экспорта')
assert(same(layout.layerOrder, layers), 'Неверный порядок слоёв')
assert(layout.minSeriesFrames === 3 && layout.maxSeriesFrames === 10, 'Неверные границы серии')
assert(same(layout.templates.map(template => template.id), ['clean', 'offset', 'detail']), 'Неверный список шаблонов')
assert(layout.demo.headlines.length === 5 && layout.demo.screens.length === 5, 'Демосерия должна содержать пять кадров')

function png(path) {
  const file = read(path)
  assert(file.length >= 33 && file.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
    file.subarray(12, 16).toString() === 'IHDR' &&
    file.readUInt32BE(16) === 1080 && file.readUInt32BE(20) === 1920, `Неверный PNG ${path}`)
  return digest(file)
}

function coordinates(box, templateId) {
  const clipped = templateId === 'offset' && box.clipToCanvas === true
  assert(check(box.x, clipped ? -270 : 0, 270) && check(box.y, clipped ? -480 : 0, 480), 'Позиция вне холста')
  assert(check(box.width, 1, 270) && check(box.height, 1, 480), 'Неверный размер области')
  assert(clipped || (box.x + box.width <= 270 && box.y + box.height <= 480), 'Область вне холста')
}

const normalized = layout.templates.map(template => {
  const { id, art, header, title, screen } = template
  const match = template.gradientCss.match(/^linear-gradient\((\d+)deg, (#[A-F0-9]{6}), (#[A-F0-9]{6})(?: (\d+)%)?\)$/i)
  assert(match && check(Number(match[1]), 0, 359) && check(Number(match[4] ?? 100), 0, 100), 'Неверный градиент')
  const keys = ['phoneFrame', 'decorations', 'calloutExample', 'calloutSurface', 'calloutIcon', 'calloutProgress']
  assert(Object.keys(art).every(key => keys.includes(key)), 'Неизвестный слой')
  assert(art.decorations.length === (id === 'offset' ? 1 : 5), 'Неверное количество декоров')
  const assets = Object.fromEntries(Object.values(art).flat().map(path => {
    assert(new RegExp(`^${id}/[a-z0-9-]+\\.png$`).test(path), 'Недопустимый путь к слою')
    return [path, png(`assets/templates/${path}`)]
  }))
  coordinates(screen, id)
  assert(screen.fit === 'contain' && check(screen.radius, 0, 30) &&
    screen.rotationDeg === (id === 'offset' ? -10 : 0) &&
    (id !== 'offset' || screen.rotationOrigin === 'center'), 'Неверная геометрия исходника')
  const titleBottom = rules.titleBottom[id]
  coordinates({ ...title, height: titleBottom - title.y })
  assert(['center', 'left'].includes(title.align) && check(title.fontSize, 1, 80) &&
    check(title.lineHeight, 0.7, 2) && check(title.letterSpacingEm, -0.2, 0.2), 'Неверные параметры заголовка')
  assert(check(header.top, 0, 50) && check(header.insetX, 0, 100) &&
    check(header.labelFontSize, 1, 40) && check(header.indexFontSize, 1, 40), 'Неверные параметры шапки')
  assert(title.fontWeight === rules.typography.titleWeight && header.labelWeight === rules.typography.appNameWeight,
    'Неверное начертание заголовка или имени')
  if (id === 'clean') {
    const ref = rules.typography.cleanReference
    assert(layout.demo.headlines[0] === ref.title &&
      Object.entries(ref.titleBox).every(([key, value]) => (key === 'bottom' ? titleBottom : title[key]) === value) &&
      title.fontSize === ref.fontSize && title.lineHeight === ref.lineHeight && title.letterSpacingEm === ref.letterSpacingEm &&
      title.align === 'center' && Object.entries(ref.header).every(([key, value]) => header[key] === value),
    'Параметры «Чистого фокуса» расходятся с утверждёнными метриками версии 1')
  }
  if (template.sideText) coordinates({ ...template.sideText, height: rules.sideTextBottom - template.sideText.y })
  if (template.callout) {
    coordinates({ ...template.callout, height: rules.callout.height })
    assert(rules.callout.imageWidth === template.callout.width - rules.callout.inset * 2 &&
      rules.callout.imageHeight === rules.callout.height - rules.callout.inset * 2, 'Неверный размер области выноски')
  }
  return {
    ...template, version: 1, sceneVersion: rules.sceneVersion, titleBottom,
    sideText: template.sideText && { ...template.sideText, bottom: rules.sideTextBottom },
    callout: template.callout && { ...template.callout, ...rules.callout },
    gradient: { angle: Number(match[1]), first: match[2], last: match[3], end: Number(match[4] ?? 100) / 100 },
    assets,
  }
})

const demoAssets = Object.fromEntries(layout.demo.screens.map(path => {
  assert(/^\.\.\/punkt-screens\/[0-9]{2}-[a-z-]+\.png$/.test(path), 'Неверный путь к демокадру')
  return [path, png(`assets/${path.slice(3)}`)]
}))
const fonts = Object.fromEntries(Object.entries(rules.typography.fonts).map(([name, hash]) => {
  const path = `${rules.typography.fontDirectory}/${name}-wght-normal.woff2`
  const bytes = read(path)
  assert(digest(bytes) === hash, `Файл шрифта расходится с утверждённой версией 1: ${path}`)
  const font = create(bytes)
  return [name, { path, sha256: hash, codepoints: font.characterSet }]
}))
const manifest = {
  ...layout, templates: normalized, demoAssets, fonts, typography: rules.typography,
}
const path = new URL('src/templates.v1.json', root)
const json = JSON.stringify(manifest) + '\n'
if (process.argv.includes('--write')) writeFileSync(path, json)
else assert(readFileSync(path, 'utf8').trimEnd() === json.trimEnd(), 'Манифест версии разошёлся с исходниками. Нужна проверка версии.')
console.log('Проверены 3 шаблона, слои 1080 × 1920 и 3 файла шрифтов.')
