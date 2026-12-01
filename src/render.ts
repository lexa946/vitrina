import sansLatin from '@fontsource-variable/noto-sans/files/noto-sans-latin-wght-normal.woff2?url'
import sansCyrillic from '@fontsource-variable/noto-sans/files/noto-sans-cyrillic-wght-normal.woff2?url'
import monoLatin from '@fontsource-variable/noto-sans-mono/files/noto-sans-mono-latin-wght-normal.woff2?url'
import { decodeSource, exportSize } from './images'
import { compose, fonts } from './templates'
import type { Frame, Project, Source } from './model'

const scale = 4
const latin = fonts['noto-sans-latin'].codepoints
const cyrillic = fonts['noto-sans-cyrillic'].codepoints
const ranges = (points: number[]) => points.map(point => `U+${point.toString(16)}`).join(',')
const supported = new Set([10, ...latin, ...cyrillic])
const segmenter = new Intl.Segmenter('ru', { granularity: 'grapheme' })
const graphemes = (str: string) => [...segmenter.segment(str)].map(item => item.segment)
let fontReady: Promise<void> | undefined

export function loadFonts() {
  const worker = self as unknown as DedicatedWorkerGlobalScope
  fontReady ??= Promise.all([
    new FontFace('VitrinaSans', `url("${sansLatin}")`, { weight: '100 900', unicodeRange: ranges(latin) }),
    new FontFace('VitrinaSans', `url("${sansCyrillic}")`, { weight: '100 900', unicodeRange: ranges(cyrillic) }),
    new FontFace('VitrinaMono', `url("${monoLatin}")`, { weight: '100 900' }),
  ].map(face => face.load())).then(fonts => {
    for (const font of fonts) worker.fonts.add(font)
  }).catch(() => {
    fontReady = undefined
    throw Error('FontUnavailable')
  })
  return fontReady
}

export function wrapText(text: string, width: number, measure: (text: string) => number) {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    const tokens = (paragraph.match(/ +|[^ ]+/gu) ?? []).flatMap(token =>
      /[\u00a0\u202f]/u.test(token) ? [token] : token.split(/(?<=[-\u2010])/u))
    let line = ''
    let gap = ''
    for (const token of tokens) {
      if (token.startsWith(' ')) { if (line) gap = token; continue }
      if (measure(line + gap + token) <= width) {
        line += gap + token
        gap = ''
        continue
      }
      if (line) lines.push(line)
      line = token
      gap = ''
      if (measure(line) <= width || line.includes('\u00a0') || line.includes('\u202f')) continue
      line = ''
      for (const grapheme of graphemes(token)) {
        if (line && measure(line + grapheme) > width) {
          lines.push(line)
          line = ''
        }
        line += grapheme
      }
    }
    lines.push(line)
  }
  return lines
}

const normalize = (text: string) => text.replace(/\r\n?/g, '\n').normalize('NFC')
function fieldText(text: string, warn: () => void) {
  return graphemes(normalize(text)).map(item => {
    if ([...item].every(char => supported.has(char.codePointAt(0)!))) return item
    warn()
    return '?'
  }).join('')
}

let surface: OffscreenCanvas | undefined
let sourceCache: { id: string; bitmap: ImageBitmap } | undefined
const artCache = new Map<string, ImageBitmap>()
const artBlobs = new Map<string, Blob>()

async function loadArt(url: string) {
  const cached = artCache.get(url)
  if (cached) {
    artCache.delete(url)
    artCache.set(url, cached)
    return cached
  }
  if (artCache.size >= 2) {
    const oldest = artCache.keys().next().value!
    artCache.get(oldest)!.close()
    artCache.delete(oldest)
  }
  let blob = artBlobs.get(url)
  if (!blob) {
    const response = await fetch(url).catch(() => { throw Error('AssetUnavailable') })
    if (!response.ok) throw Error('AssetUnavailable')
    blob = await response.blob()
    artBlobs.set(url, blob)
  }
  const bitmap = await createImageBitmap(blob).catch(() => { throw Error('AssetUnavailable') })
  artCache.set(url, bitmap)
  return bitmap
}

export function clearSource() {
  sourceCache?.bitmap.close()
  sourceCache = undefined
}

export function releaseRenderer() {
  clearSource()
  for (const bitmap of artCache.values()) bitmap.close()
  artCache.clear()
  if (surface) { surface.width = 1; surface.height = 1 }
  surface = undefined
}

export async function sourceBitmap(source: Source) {
  if (sourceCache?.id !== source.id) {
    clearSource()
    sourceCache = { id: source.id, bitmap: (await decodeSource(source.blob)).bitmap }
  }
  return sourceCache.bitmap
}

export function thumbnail(bitmap: ImageBitmap | OffscreenCanvas, maxWidth: number): ImageBitmap {
  const width = Math.min(maxWidth, bitmap.width)
  const height = Math.max(1, Math.round(width * bitmap.height / bitmap.width))
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  return canvas.transferToImageBitmap()
}

export type RenderTarget = { project: Project; frame: Frame; source: Source; index: number }
export async function rasterize({ project, frame, source, index }: RenderTarget) {
  const scene = compose(project.template, frame, source, project.series, index, project.frames.length)
  await loadFonts()
  const bitmap = await sourceBitmap(source)
  const canvas = surface ??= new OffscreenCanvas(exportSize.width, exportSize.height)
  const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb', willReadFrequently: true })!
  const scaled = (n: number) => n * scale
  const warnings = new Set<string>()
  const { gradient, box, image, title, header } = scene
  const angle = gradient.angle * Math.PI / 180
  const dx = Math.sin(angle)
  const dy = -Math.cos(angle)
  const half = (Math.abs(dx) * canvas.width + Math.abs(dy) * canvas.height) / 2
  const cx = canvas.width / 2
  const cy = canvas.height / 2
  const bg = ctx.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half)
  bg.addColorStop(0, gradient.first)
  bg.addColorStop(gradient.end, gradient.last)
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(await loadArt(scene.decoration), 0, 0)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(scaled(box.x), scaled(box.y), scaled(box.width), scaled(box.height), scaled(box.radius))
  ctx.clip()
  ctx.drawImage(bitmap, scaled(image.x), scaled(image.y), scaled(image.width), scaled(image.height))
  ctx.restore()
  ctx.drawImage(await loadArt(scene.phoneFrame), 0, 0)

  ctx.textBaseline = 'top'
  ctx.textAlign = 'right'
  ctx.letterSpacing = '0px'
  ctx.fillStyle = header.indexColor
  ctx.font = `400 ${scaled(header.indexFontSize)}px VitrinaMono`
  const indexX = scaled(270 - header.insetX)
  const headerY = scaled(header.top)
  const nameRight = indexX - ctx.measureText(header.index).width - scaled(8)
  ctx.fillText(header.index, indexX, headerY)

  if (header.appName) {
    const x = scaled(header.insetX)
    const nameX = x + scaled(12)
    const lineY = headerY + scaled(6)
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, headerY, nameRight - x, scaled(22))
    ctx.clip()
    ctx.strokeStyle = ctx.fillStyle = header.labelColor
    ctx.lineWidth = scaled(1.4)
    ctx.beginPath()
    ctx.moveTo(x, lineY)
    ctx.lineTo(x + scaled(3), lineY + scaled(3))
    ctx.lineTo(x + scaled(8), lineY - scaled(3))
    ctx.stroke()
    ctx.font = `${header.labelWeight} ${scaled(header.labelFontSize)}px VitrinaSans`
    ctx.textAlign = 'left'
    const name = fieldText(header.appName, () => warnings.add('Имя приложения содержит символы, которых нет в шрифте.'))
    if (name.includes('\n') || ctx.measureText(name).width > nameRight - nameX) {
      warnings.add('Имя приложения не помещается. Сократите его.')
    }
    ctx.fillText(name.split('\n')[0], nameX, headerY)
    ctx.restore()
  }

  if (title.text) {
    ctx.save()
    const width = scaled(title.width)
    const x = scaled(title.x)
    const y = scaled(title.y)
    const height = scaled(title.bottom - title.y)
    const lineHeight = scaled(title.fontSize * title.lineHeight)
    ctx.beginPath()
    ctx.rect(x, y, width, height)
    ctx.clip()
    ctx.font = `${title.fontWeight} ${scaled(title.fontSize)}px VitrinaSans`
    ctx.letterSpacing = `${scaled(title.fontSize * title.letterSpacingEm)}px`
    ctx.fillStyle = title.color
    ctx.textAlign = 'center'
    const text = fieldText(title.text, () => warnings.add('Заголовок содержит символы, которых нет в шрифте.'))
    const measure = (str: string) => ctx.measureText(str).width
    const lines = wrapText(text, width, measure)
    if (lines.length * lineHeight > height || lines.some(line => measure(line) > width)) {
      warnings.add('Заголовок не помещается. Сократите его.')
    }
    lines.slice(0, Math.ceil(height / lineHeight)).forEach((line, i) => {
      ctx.fillText(line, x + width / 2, y + i * lineHeight)
    })
    ctx.restore()
  }
  return { canvas, warnings: [...warnings] }
}
