import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { create } from 'fontkit'

const root = new URL('../', import.meta.url)
const read = path => readFileSync(new URL(path, root))
const layout = JSON.parse(read('assets/templates/manifests/layout-v1.json'))
const rules = JSON.parse(read('assets/templates/manifests/render-v1.json'))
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
  assert(/^\.\.\/\.\.\/punkt-screens\/[0-9]{2}-[a-z-]+\.png$/.test(path), 'Неверный путь к демокадру')
  return [path, png(`assets/${path.slice(6)}`)]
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
const path = new URL('assets/templates/manifests/templates.v1.json', root)
const json = JSON.stringify(manifest) + '\n'
if (process.argv.includes('--write')) writeFileSync(path, json)
else assert(readFileSync(path, 'utf8').trimEnd() === json.trimEnd(), 'Манифест версии разошёлся с исходниками. Нужна проверка версии.')
const v2 = JSON.parse(read('assets/templates/manifests/layout-v2.json'))
assert(v2.canvas.width === 1080 && v2.canvas.height === 1920 && v2.canvas.unit === 'px' && v2.canvas.origin === 'top-left', 'Неверный холст v2')
assert(same(v2.layerOrder, ['background', 'decor', 'screenshot', 'headline', 'metadata']), 'Неверные слои v2')
assert(same(v2.templates.map(item => item.id), ['frameless', 'title-bottom']), 'Неверные идентификаторы v2')
assert(v2.demo.titles.length === 5 && same(v2.demo.screens, layout.demo.screens), 'Неверная демонстрация v2')
v2.templates = v2.templates.map(item => {
  const { id, screen, title, meta, layers } = item
  for (const box of [screen, title, { ...meta, height: meta.fontSize }]) {
    assert(check(box.x, 0, 1080) && check(box.y, 0, 1920) && check(box.width, 1, 1080) && check(box.height, 1, 1920) &&
      box.x + box.width <= 1080 && box.y + box.height <= 1920, `Геометрия вне холста: ${id}`)
  }
  assert(check(title.minFontSize, 1, title.fontSize) && title.maxLines === 2 &&
    title.align === 'left' && ['top', 'center'].includes(title.verticalAlign) &&
    title.fontWeight === rules.typography.titleWeight && check(screen.cornerRadius, 0, 100) &&
    screen.deviceFrame === false && check(screen.shadow.blur, 0, 200) &&
    /^#[0-9a-f]{8}$/i.test(screen.shadow.color), `Некорректные параметры v2: ${id}`)
  assert(same(Object.keys(layers), ['background', 'decor']), `Неверные ресурсы v2: ${id}`)
  const assets = Object.fromEntries(Object.entries(layers).map(([layer, resource]) => {
    assert(resource === `${id}/${layer}.png`, `Некорректный путь: ${resource}`)
    return [resource, png(`assets/templates/${resource}`)]
  }))
  return { ...item, version: 1, sceneVersion: 2, assets }
})
const v2Path = new URL('assets/templates/manifests/templates.v2.json', root)
const v2Json = JSON.stringify(v2, null, 2) + '\n'
if (process.argv.includes('--write')) writeFileSync(v2Path, v2Json)
else assert(readFileSync(v2Path, 'utf8').replaceAll('\r\n', '\n') === v2Json, 'Манифест v2 расходится с рабочими ресурсами')
const v3 = JSON.parse(read('assets/templates/manifests/index-v3.json'))
assert(same(v3.map(item => item.id), ['red-ribbon', 'soft-diagonal', 'geometry', 'gradient-collection', 'acid-accent', 'panorama', 'neon-events']),
  'Неверный список шаблонов V3')
const v3Layers = ['background', 'decor', 'shadow', 'screen', 'frame', 'text']
for (const { id, layout } of v3) {
  const dir = `assets/templates/${id}/`
  assert(layout === `../${id}/layout.json`, `Некорректный путь манифеста V3: ${id}`)
  const manifest = JSON.parse(read(`assets/templates/manifests/${layout}`))
  assert(same(manifest.layerOrder, v3Layers), `Порядок слоёв V3: ${id}`)
  const variants = manifest.models ?? [manifest, ...manifest.variantLayouts]
  for (const length of [3, 4, 5]) assert(variants.some(model => model.exports.length === length), `Отсутствует раскладка ${length}: ${id}`)
  for (const model of variants) {
    const gapByFrame = new Map(model.omitted.map(gap => [gap.between[0], gap]))
    let position = 0
    for (const [index, frame] of model.exports.entries()) {
      assert(frame.frame === index + 1 && frame.x === position && frame.y === 0 &&
        frame.width === 1080 && frame.height === 1920, `Граница экспорта ${index + 1}: ${id}`)
      position += frame.width
      const gap = gapByFrame.get(index + 1)
      if (gap) {
        assert(index < model.exports.length - 1 && same(gap.between, [index + 1, index + 2]) &&
          gap.x === position && gap.y === 0 && gap.width === 52 && gap.height === 1920, `Некорректный стык: ${id}`)
        position += gap.width
      }
    }
    assert(position === model.canvas.width && model.canvas.height === 1920, `Некорректный холст: ${id}`)
    for (const phone of model.phones) {
      assert(/^\.\.\/\.\.\/punkt-screens\/0[1-5]-[a-z]+\.png$/.test(phone.source), `Исходник телефона: ${id}`)
      if (phone.displayQuad) assert(phone.displayQuad.length === 4 &&
        phone.displayQuad.every(point => point.length === 2 && point.every(Number.isFinite)), `Плоскость дисплея: ${id}`)
    }
  }
  for (const ordinal of ['01', '02', '03', '04']) {
    if (id === 'neon-events') {
      assert(read(`${dir}layers/background/${ordinal}.png`).equals(read(`${dir}layers/background/01.png`)),
        'У neon-events изменился общий фон. Обновите seriesArtUrl.')
    }
    png(`${dir}frames/${ordinal}.png`)
    for (const layer of ['background', 'decor', 'shadow', 'frame']) png(`${dir}layers/${layer}/${ordinal}.png`)
  }
}
assert(create(read('assets/templates/licenses/Lora-Variable.ttf')).familyName === 'Lora', 'Неверный шрифт V3')
console.log('Проверены 12 шаблонов, слои 1080 × 1920 и 4 файла шрифтов.')
