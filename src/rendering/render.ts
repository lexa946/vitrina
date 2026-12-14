import { outputCount } from '../project-query'
import { drawFan } from './fan'
import { drawSilkRibbon } from './silk-ribbon'
import { clearRenderBases, renderBase } from './render-base'
import { decodeSource, exportSize } from './images'
import { compose, demoId, fonts, fontUrl, typography } from '../templates/templates'
import { inkBounds } from './ink-bounds'
import type { Frame, Project, Source } from '../model'
import type { RenderWarning, TextField } from './render-warning'
import { isSeriesComposition } from '../templates/template-registry'
import { createSeriesScene } from './render-series'
import { drawFrameScene, type FrameScene } from './frame-scene'

const scale = 4
const latin = fonts['noto-sans-latin'].codepoints
const cyrillic = fonts['noto-sans-cyrillic'].codepoints
const ranges = (points: number[]) => points.map(point => `U+${point.toString(16)}`).join(',')
const supported = new Set([10, ...latin, ...cyrillic])
const segmenter = new Intl.Segmenter(typography.locale, { granularity: 'grapheme' })
const graphemes = (str: string) => [...segmenter.segment(str)].map(item => item.segment)
let fontReady: Promise<void> | undefined

export function loadFonts() {
  const worker = self as unknown as DedicatedWorkerGlobalScope
  const { families, variableWeight: weight } = typography
  fontReady ??= Promise.all([
    new FontFace(families.sans, `url("${fontUrl('noto-sans-latin')}")`, { weight, unicodeRange: ranges(latin) }),
    new FontFace(families.sans, `url("${fontUrl('noto-sans-cyrillic')}")`, { weight, unicodeRange: ranges(cyrillic) }),
    new FontFace(families.mono, `url("${fontUrl('noto-sans-mono-latin')}")`, { weight }),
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
  let unsupported = false
  const result = graphemes(normalize(text)).map(item => {
    if ([...item].every(char => supported.has(char.codePointAt(0)!))) return item
    unsupported = true
    return typography.unsupportedGlyph
  }).join('')
  if (unsupported) warn()
  return result
}

let surface: OffscreenCanvas | undefined
let phoneSurface: OffscreenCanvas | undefined
let sourceCache: { id: string; bitmap: ImageBitmap } | undefined
const artCache = new Map<string, ImageBitmap>()
const artBlobs = new Map<string, Blob>()
// Enough for the largest series, without retaining every template tried in the editor.
const artBlobBudget = 12 * 1024 * 1024
let artBlobBytes = 0

async function loadArt(url: string, tint?: string) {
  const key = tint ? JSON.stringify([url, tint]) : url
  const cached = artCache.get(key)
  if (cached) {
    artCache.delete(key)
    artCache.set(key, cached)
    return cached
  }
  // Keep one frame's layers so shared backgrounds survive until the next frame.
  if (artCache.size >= 4) {
    const oldest = artCache.keys().next().value!
    artCache.get(oldest)!.close()
    artCache.delete(oldest)
  }
  let blob = artBlobs.get(url)
  if (!blob) {
    const response = await fetch(url).catch(() => { throw Error('AssetUnavailable') })
    if (!response.ok) throw Error('AssetUnavailable')
    blob = await response.blob()
    if (blob.size <= artBlobBudget) {
      while (artBlobBytes + blob.size > artBlobBudget) {
        const oldest = artBlobs.keys().next().value!
        artBlobBytes -= artBlobs.get(oldest)!.size
        artBlobs.delete(oldest)
      }
      artBlobs.set(url, blob)
      artBlobBytes += blob.size
    }
  } else {
    artBlobs.delete(url)
    artBlobs.set(url, blob)
  }
  let bitmap = await createImageBitmap(blob).catch(() => { throw Error('AssetUnavailable') })
  if (tint) {
    const layer = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = layer.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = tint
    ctx.fillRect(0, 0, layer.width, layer.height)
    bitmap = layer.transferToImageBitmap()
  }
  artCache.set(key, bitmap)
  return bitmap
}

export function clearSource() {
  sourceCache?.bitmap.close()
  sourceCache = undefined
}

export function releaseRenderer() {
  clearRenderBases()
  clearSource()
  for (const bitmap of artCache.values()) bitmap.close()
  artCache.clear()
  artBlobs.clear()
  artBlobBytes = 0
  if (surface) { surface.width = 1; surface.height = 1 }
  surface = undefined
  if (phoneSurface) { phoneSurface.width = 1; phoneSurface.height = 1 }
  phoneSurface = undefined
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

export type RenderTarget = { project: Project; frame: Frame; source?: Source; index: number
  sources?: ReadonlyMap<string, Source> }
type Scene = ReturnType<typeof compose>
type Canvas = OffscreenCanvasRenderingContext2D
const scaled = (n: number) => n * scale

function drawPhone(ctx: Canvas, scene: Scene, bitmap: ImageBitmap | undefined, frame?: ImageBitmap) {
  const { box, image, rotation, sourceRect, shadow } = scene
  ctx.save()
  if (rotation.degrees) {
    ctx.translate(scaled(rotation.x), scaled(rotation.y))
    ctx.rotate(rotation.degrees * Math.PI / 180)
    ctx.translate(-scaled(rotation.x), -scaled(rotation.y))
  }
  if (shadow) {
    ctx.save()
    ctx.shadowColor = shadow.color
    ctx.shadowOffsetX = shadow.x
    ctx.shadowOffsetY = shadow.y
    ctx.shadowBlur = shadow.blur
    const x = Math.max(box.x, image.x), y = Math.max(box.y, image.y)
    const width = Math.min(box.x + box.width, image.x + image.width) - x
    const height = Math.min(box.y + box.height, image.y + image.height) - y
    ctx.beginPath()
    ctx.roundRect(scaled(x), scaled(y), scaled(width), scaled(height), scaled(box.radius))
    ctx.fillStyle = shadow.color
    ctx.fill()
    ctx.restore()
  }
  ctx.beginPath()
  ctx.roundRect(scaled(box.x), scaled(box.y), scaled(box.width), scaled(box.height), scaled(box.radius))
  ctx.clip()
  if (!bitmap) {
    ctx.fillStyle = '#182326'
    ctx.fillRect(scaled(box.x), scaled(box.y), scaled(box.width), scaled(box.height))
  } else if (sourceRect) ctx.drawImage(bitmap, sourceRect.x, sourceRect.y, sourceRect.width, sourceRect.height,
    scaled(image.x), scaled(image.y), scaled(image.width), scaled(image.height))
  else ctx.drawImage(bitmap, scaled(image.x), scaled(image.y), scaled(image.width), scaled(image.height))
  ctx.restore()
  if (frame) ctx.drawImage(frame, 0, 0)
}

function drawCallout(ctx: Canvas, bitmap: ImageBitmap, callout: NonNullable<Scene['callout']>) {
  const { x, y, width, borderRadius, inset, imageWidth, imageHeight, crop, demoText } = callout
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(scaled(x), scaled(y), scaled(width), scaled(callout.height), scaled(borderRadius))
  ctx.fillStyle = callout.fill
  ctx.shadowColor = '#10082180'
  ctx.shadowOffsetY = scaled(7)
  ctx.shadowBlur = scaled(20)
  ctx.fill()
  ctx.restore()
  if (crop) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(scaled(x + inset), scaled(y + inset), scaled(imageWidth), scaled(imageHeight), scaled(borderRadius - inset))
    ctx.clip()
    ctx.drawImage(bitmap, crop.x * bitmap.width, crop.y * bitmap.height, crop.width * bitmap.width, crop.height * bitmap.height,
      scaled(x + inset), scaled(y + inset), scaled(imageWidth), scaled(imageHeight))
    ctx.restore()
  } else if (demoText) {
    ctx.save()
    ctx.textBaseline = 'top'
    ctx.textAlign = 'left'
    ctx.letterSpacing = '0px'
    const [r, g, b] = [1, 3, 5].map(i => parseInt(callout.fill.slice(i, i + 2), 16) / 255)
    const ink = 0.21 * r + 0.72 * g + 0.07 * b > 0.55 ? callout.textColor : '#FFFFFF'
    ctx.fillStyle = ink
    for (const [style, value] of [[callout.label, demoText.label], [callout.value, demoText.value]] as const) {
      ctx.font = `${style.fontWeight} ${scaled(style.fontSize)}px ${typography.families.sans}`
      ctx.fillText(value, scaled(style.x), scaled(style.y), scaled(x + width - inset - style.x - 22))
    }
    if (demoText.icon === callout.example.icon) {
      ctx.globalAlpha = 0.2
      ctx.fillRect(scaled(callout.label.x), scaled(y + 62), scaled(204), scaled(4))
      ctx.globalAlpha = 0.8
      ctx.fillRect(scaled(callout.label.x), scaled(y + 62), scaled(204 * callout.example.progress), scaled(4))
      ctx.globalAlpha = 1
      ctx.beginPath()
      ctx.arc(scaled(callout.demoIcon.x + 7), scaled(callout.demoIcon.y + 7), scaled(7), 0, Math.PI * 2)
      ctx.strokeStyle = ink
      ctx.lineWidth = scaled(1)
      ctx.stroke()
      ctx.clip()
      ctx.fillRect(scaled(callout.demoIcon.x), scaled(callout.demoIcon.y + 7), scaled(14), scaled(7))
    } else {
      const { x: iconX, y: iconY, size } = callout.demoIcon
      ctx.translate(scaled(iconX), scaled(iconY))
      ctx.scale(scaled(size) / 14, scaled(size) / 14)
      ctx.strokeStyle = ink
      ctx.lineWidth = 1.4
      ctx.beginPath()
      if (demoText.icon === '▦') {
        ctx.roundRect(1, 3, 12, 10, 2)
        ctx.moveTo(1, 7); ctx.lineTo(13, 7)
        ctx.moveTo(4, 1); ctx.lineTo(4, 5)
        ctx.moveTo(10, 1); ctx.lineTo(10, 5)
      } else {
        ctx.moveTo(2, 12); ctx.lineTo(12, 2)
        ctx.moveTo(6, 2); ctx.lineTo(12, 2); ctx.lineTo(12, 8)
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}

function drawTextBlock(
  ctx: Canvas, block: {
    x: number; y: number; width: number; bottom: number; text: string; color: string
    fontSize: number; fontWeight: number; lineHeight: number; letterSpacingEm?: number; align?: string
    minFontSize?: number; maxLines?: number; verticalAlign?: string
  }, field: TextField, warnings: RenderWarning[], preferred?: string,
) {
  const { text, bottom, fontWeight, color } = block
  const width = scaled(block.width)
  const x = scaled(block.x)
  const y = scaled(block.y)
  const limit = scaled(bottom)
  const height = limit - y
  let fontSize = block.fontSize
  const centered = block.align === 'center'
  ctx.save()
  ctx.textAlign = centered ? 'center' : 'left'
  const normalized = fieldText(text, () => warnings.push({ code: 'MISSING_GLYPHS', params: { field } }))
  const measure = (str: string) => ctx.measureText(str).width
  const layout = () => {
    ctx.font = `${fontWeight} ${scaled(fontSize)}px ${typography.families.sans}`
    ctx.letterSpacing = `${scaled(fontSize * (block.letterSpacingEm ?? 0))}px`
    return wrapText(normalized, width, measure)
  }
  let lines = layout()
  while (block.minFontSize !== undefined && fontSize > block.minFontSize &&
    (lines.length > (block.maxLines ?? Infinity) || lines.length * scaled(fontSize * block.lineHeight) > height ||
      lines.some(line => measure(line) > width))) {
    fontSize = Math.max(block.minFontSize, fontSize - 0.5)
    lines = layout()
  }
  const lineHeight = scaled(fontSize * block.lineHeight)
  const visibleCount = Math.min(block.maxLines ?? Infinity, Math.ceil(height / lineHeight))
  const offset = block.verticalAlign === 'center' ? Math.max(0, (height - Math.min(visibleCount, lines.length) * lineHeight) / 2) : 0
  const anchor = centered ? x + width / 2 : x
  const visible = lines.slice(0, visibleCount).map((text, i) => {
    const baseline = y + offset + i * lineHeight
    const metrics = ctx.measureText(text)
    return { text, baseline, width: metrics.width, ink: inkBounds(metrics, anchor, baseline) }
  })
  // Keep the approved baseline and line spacing, opening the clip above the
  // nominal top only where the actual glyph ink extends above it.
  const top = Math.min(y, ...visible.map(line => Math.floor(line.ink.y) - 1))
  const clip = { x, y: top, width, height: limit - top }
  if (lines.length > visibleCount || lines.length * lineHeight > height ||
    visible.some(line => line.width > width || line.ink.y + line.ink.height > limit)) {
    warnings.push({ code: 'TEXT_CLIPPED', params: { field }, bounds: clip })
  }
  ctx.beginPath()
  ctx.rect(clip.x, clip.y, clip.width, clip.height)
  ctx.clip()
  ctx.fillStyle = preferred ?? color
  for (const line of visible) ctx.fillText(line.text, anchor, line.baseline)
  ctx.restore()
}

export async function rasterize(target: RenderTarget, reuseBase = false) {
  await loadFonts()
  const canvas = surface ??= new OffscreenCanvas(exportSize.width, exportSize.height)
  const ctx = canvas.getContext('2d', { alpha: false, colorSpace: 'srgb', willReadFrequently: true })!
  const { project, index, sources } = target
  const id = project.template.id
  const scene = isSeriesComposition(id) && sources
    ? createSeriesScene(ctx, id, project, sources, index, loadArt, sourceBitmap, wrapText)
    : createFrameCompositionScene(ctx, target)
  const warnings = await drawFrameScene(scene, reuseBase ? renderBase(ctx, project.id) : undefined)
  return { canvas, warnings }
}

function drawAurora(ctx: Canvas, index: number, colors: Record<string, string>) {
  ctx.save()
  ctx.scale(scale, scale)
  if (index % 2) ctx.transform(-1, 0, 0, 1, 270, 0)
  const beam = (x: number, y: number, width: number, color: string) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.transform(width, 0, -72, 210, 0, 0)
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    glow.addColorStop(0, color)
    glow.addColorStop(0.45, color + '88')
    glow.addColorStop(1, color + '00')
    ctx.fillStyle = glow
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  beam(65, 305, 100, colors.violet)
  beam(195, 295, 98, colors.violet)
  beam(17, 290, 64, colors.accent)
  beam(250, 320, 70, colors.accent)
  ctx.restore()
}

function drawCleanDecor(ctx: Canvas, index: number, color: string) {
  ctx.save()
  ctx.fillStyle = color
  // Adjacent half-waves share both height and slope at the frame edge.
  const bend = index % 2 ? 200 : -200
  const arc = (y: number) => ctx.bezierCurveTo(360, y + bend, 720, y + bend, 1080, y)
  let top = 570
  for (const [bottom, opacity] of [[666, 0.12], [750, 0.24], [820, 0.4]]) {
    ctx.globalAlpha = opacity
    ctx.beginPath()
    ctx.moveTo(0, top)
    arc(top)
    ctx.lineTo(1080, bottom)
    ctx.bezierCurveTo(720, bottom + bend, 360, bottom + bend, 0, bottom)
    ctx.closePath()
    ctx.fill()
    top = bottom
  }
  ctx.globalAlpha = 0.29
  ctx.beginPath()
  ctx.arc(540, 1360, 520, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function createFrameCompositionScene(ctx: Canvas, { project, frame, source, index }: RenderTarget): FrameScene {
  const { canvas } = ctx
  if (!source && frame.sourceId) throw Error('MissingExportSource')
  const scene = compose(project.template, frame, source ?? exportSize, project.series, index, outputCount(project), project.id === demoId)
  const warnings: RenderWarning[] = []
  const { colors } = scene
  const preferred = colors.heading
  const { gradient, title, header, sideText, callout } = scene
  const drawBackground = async () => {
    if (scene.fan) return drawFan(ctx, index, colors, scene.fan.gap, scene.fan.opacity)
    if (project.template.id === 'title-bottom') return drawSilkRibbon(ctx, index, colors)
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
    if (scene.background) ctx.drawImage(await loadArt(scene.background), 0, 0)
    if (project.template.id === 'clean') drawCleanDecor(ctx, index, colors.accent)
    if (project.template.id === 'detail') drawAurora(ctx, index, colors)
    if (scene.decoration) {
      const tint = project.template.id === 'offset' ? colors.accent : undefined
      ctx.drawImage(await loadArt(scene.decoration, tint), 0, 0)
    }
  }
  const drawDevice = async () => {
    const bitmap = source ? await sourceBitmap(source) : undefined
    const phoneFrame = scene.phoneFrame ? await loadArt(scene.phoneFrame) : undefined
    if (scene.phoneOpacity < 1) {
      phoneSurface ??= new OffscreenCanvas(canvas.width, canvas.height)
      const phone = phoneSurface.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!
      phone.clearRect(0, 0, canvas.width, canvas.height)
      drawPhone(phone, scene, bitmap, phoneFrame)
      ctx.save()
      ctx.globalAlpha = scene.phoneOpacity
      ctx.drawImage(phoneSurface, 0, 0)
      ctx.restore()
    } else drawPhone(ctx, scene, bitmap, phoneFrame)
  }
  const drawDetail = async () => {
    if (source && callout && (callout.crop || callout.demoText)) drawCallout(ctx, await sourceBitmap(source), callout)
  }
  const drawTexts = () => {
    if (scene.detailOutside) warnings.push({ code: 'DETAIL_OUTSIDE_CROP', params: {} })

    ctx.textBaseline = typography.baseline as CanvasTextBaseline
    ctx.textAlign = 'right'
    ctx.letterSpacing = '0px'
    ctx.font = `${typography.indexWeight} ${scaled(header.indexFontSize)}px ${typography.families.mono}`
    const indexX = scaled(270 - header.insetX)
    const headerY = scaled(header.top)
    const metrics = typography.header
    const indexMetrics = ctx.measureText(header.index)
    const nameRight = indexX - indexMetrics.width - scaled(metrics.indexGap)
    ctx.fillStyle = colors.index
    ctx.fillText(header.index, indexX, headerY)

    if (header.appName) {
      const x = scaled(header.insetX)
      const nameX = x + scaled(metrics.nameOffset)
      const lineY = headerY + scaled(metrics.tickY)
      ctx.save()
      ctx.font = `${header.labelWeight} ${scaled(header.labelFontSize)}px ${typography.families.sans}`
      ctx.textAlign = 'left'
      const name = fieldText(header.appName, () => warnings.push({ code: 'MISSING_GLYPHS', params: { field: 'appName' } }))
      const firstLine = name.split('\n')[0]
      const nameMetrics = ctx.measureText(firstLine)
      if (name.includes('\n') || nameMetrics.width > nameRight - nameX) {
        warnings.push({ code: 'TEXT_CLIPPED', params: { field: 'appName' } })
      }
      const nameInk = inkBounds(nameMetrics, nameX, headerY)
      const top = Math.min(headerY, Math.floor(nameInk.y) - 1)
      const clip = { x, y: top, width: nameRight - x, height: headerY + scaled(metrics.height) - top }
      ctx.beginPath()
      ctx.rect(clip.x, clip.y, clip.width, clip.height)
      ctx.clip()
      ctx.strokeStyle = ctx.fillStyle = colors.appLabel
      ctx.lineWidth = scaled(metrics.tickStroke)
      ctx.beginPath()
      const [[firstX, firstY], ...rest] = metrics.tickPoints
      ctx.moveTo(x + scaled(firstX), lineY + scaled(firstY))
      for (const [dx, dy] of rest) ctx.lineTo(x + scaled(dx), lineY + scaled(dy))
      ctx.stroke()
      ctx.fillText(firstLine, nameX, headerY)
      ctx.restore()
    }

    if (title.text) drawTextBlock(ctx, title, 'title', warnings, preferred)
    if (sideText?.text) {
      drawTextBlock(ctx, { ...sideText, y: sideText.y + sideText.verticalPaddingTop },
        'sideText', warnings, colors.sideText)
      ctx.save()
      ctx.strokeStyle = colors.line ?? sideText.lineAboveColor
      ctx.lineWidth = scaled(1)
      ctx.beginPath()
      ctx.moveTo(scaled(sideText.x), scaled(sideText.y))
      ctx.lineTo(scaled(sideText.x + sideText.width), scaled(sideText.y))
      ctx.stroke()
      ctx.restore()
    }
  }
  const baseLayers = [drawBackground, drawDevice, drawDetail]
  return {
    layers: [...baseLayers, drawTexts],
    warnings,
    base: {
      key: JSON.stringify([project.template, index, source?.id, gradient, colors.accent, colors.violet, callout?.fill,
        colors.secondaryAccent, scene.fan, scene.background, frame.fit, frame.detail]),
      layerCount: baseLayers.length,
    },
  }
}
