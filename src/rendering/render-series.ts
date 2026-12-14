import type { FrameScene } from './frame-scene'
import type { MainFit, Project, Source } from '../model'
import { defaultPlacement, fullRect } from '../project-geometry'
import type { RenderWarning } from './render-warning'
import { inkBounds } from './ink-bounds'
import { contain, demoId, projectColors, typography, seriesArtUrl } from '../templates/templates'
import { templateKey, type SeriesTemplateId } from '../templates/template-registry'
import { recolorBackground, recolorDecor } from './series-colors'
import { ribbonPath } from '../templates/red-ribbon'
import { drawLightTrail } from './light-trail'
import { drawAcidExtension, drawCollectionCircles, drawCollectionGradient } from './collection-background'
import { casePadding, drawTable, tableCase } from './phone-table'
import { decorLabels, displayQuad, paletteFor, phoneTouches, resolveSeries, seriesLayerOrder, seriesModel,
  textColorRole, type Phone, type Point } from '../templates/series-layout'
import loraUrl from '../../assets/fonts/Lora-Variable.ttf?url'

type Canvas = OffscreenCanvasRenderingContext2D
type BitmapLoader = (source: Source) => Promise<ImageBitmap>
type ArtLoader = (url: string) => Promise<ImageBitmap>
type Wrap = (text: string, width: number, measure: (text: string) => number) => string[]
const fonts = { 'Noto Sans': typography.families.sans, Lora: 'Skrinpak Lora' }
let lora: Promise<FontFace> | undefined

function loadLora() {
  return lora ??= new FontFace(fonts.Lora, `url("${loraUrl}")`, { weight: '400 700' }).load().then(face => {
    (self as unknown as DedicatedWorkerGlobalScope).fonts.add(face)
    return face
  }).catch(() => { lora = undefined; throw Error('FontUnavailable') })
}

function projection([a, b, c, d]: Point[]) {
  const sx = a[0] - b[0] + c[0] - d[0], sy = a[1] - b[1] + c[1] - d[1]
  const dx1 = b[0] - c[0], dx2 = d[0] - c[0], dy1 = b[1] - c[1], dy2 = d[1] - c[1]
  const det = dx1 * dy2 - dx2 * dy1
  const g = (sx * dy2 - sy * dx2) / det, h = (dx1 * sy - dy1 * sx) / det
  return (u: number, v: number): Point => {
    const z = 1 + g * u + h * v
    return [((b[0] * (1 + g) - a[0]) * u + (d[0] * (1 + h) - a[0]) * v + a[0]) / z,
      ((b[1] * (1 + g) - a[1]) * u + (d[1] * (1 + h) - a[1]) * v + a[1]) / z]
  }
}

function textureTriangle(ctx: Canvas, texture: OffscreenCanvas, [a, b, c]: Point[], [p, q, r]: Point[]) {
  const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - a[0], vy = c[1] - a[1]
  const det = ux * vy - uy * vx
  const transform = (k: 0 | 1) => {
    const m = ((q[k] - p[k]) * vy - (r[k] - p[k]) * uy) / det
    const n = (ux * (r[k] - p[k]) - vx * (q[k] - p[k])) / det
    return [m, n, p[k] - m * a[0] - n * a[1]]
  }
  const [m, n, tx] = transform(0), [j, k, ty] = transform(1)
  const center = [(p[0] + q[0] + r[0]) / 3, (p[1] + q[1] + r[1]) / 3]
  ctx.save()
  ctx.beginPath()
  for (const [i, vertex] of [p, q, r].entries()) {
    const dx = vertex[0] - center[0], dy = vertex[1] - center[1]
    const length = Math.hypot(dx, dy) || 1
    const x = vertex[0] + dx / length, y = vertex[1] + dy / length
    if (i) ctx.lineTo(x, y)
    else ctx.moveTo(x, y)
  }
  ctx.closePath()
  ctx.clip()
  ctx.transform(m, j, n, k, tx, ty)
  ctx.drawImage(texture, 0, 0)
  ctx.restore()
}

function projectTexture(ctx: Canvas, texture: OffscreenCanvas, quad: Point[], perspective: boolean) {
  const project = projection(quad)
  const steps = perspective ? 12 : 1
  for (let row = 0; row < steps; row++) for (let col = 0; col < steps; col++) {
    const uv: Point[] = [[col, row], [col + 1, row], [col + 1, row + 1], [col, row + 1]]
      .map(([u, v]) => [u / steps, v / steps])
    const src = uv.map(([u, v]): Point => [u * texture.width, v * texture.height])
    const dst = uv.map(([u, v]) => project(u, v))
    for (const ids of [[0, 1, 2], [0, 2, 3]]) {
      textureTriangle(ctx, texture, ids.map(i => src[i]), ids.map(i => dst[i]))
    }
  }
}

async function phoneTexture(phone: Phone, source: Source | undefined, fit: MainFit | undefined,
  id: SeriesTemplateId, loadSource: BitmapLoader, demo: boolean) {
  const inset = phone.safeAreaInset ?? phone.screenInset ?? 16
  const width = Math.round(phone.width - inset * 2), height = Math.round(phone.height - inset * 2)
  const texture = new OffscreenCanvas(width, height)
  const ctx = texture.getContext('2d', !source && phone.displayQuad ? { willReadFrequently: true } : undefined)!
  ctx.beginPath()
  ctx.roundRect(0, 0, width, height, (phone.cornerRadius ?? 96) - inset)
  ctx.clip()
  ctx.fillStyle = '#182326'
  ctx.fillRect(0, 0, width, height)
  if (!source) return texture
  const bitmap = await loadSource(source)
  const crop = fit?.rect ?? fullRect
  const sw = crop.width * bitmap.width, sh = crop.height * bitmap.height
  const fitBox = contain({ x: 0, y: 0, width, height }, sw, sh)
  const { zoom, offsetX, offsetY } = fit?.placements?.[templateKey(id)] ?? defaultPlacement
  const w = fitBox.width * zoom, h = fitBox.height * zoom
  const x = (width - w + offsetX * Math.abs(width - w)) / 2
  const y = (height - h + offsetY * Math.abs(height - h)) / 2
  if (demo && phone.filter) ctx.filter = phone.filter
  ctx.drawImage(bitmap, crop.x * bitmap.width, crop.y * bitmap.height, sw, sh, x, y, w, h)
  if (phone.displayQuad) {
    // Read back once before drawing 288 triangles onto the CPU-backed export canvas.
    const snapshot = new OffscreenCanvas(width, height)
    snapshot.getContext('2d', { willReadFrequently: true })!.drawImage(texture, 0, 0)
    texture.width = 1
    texture.height = 1
    return snapshot
  }
  return texture
}

function roundedQuad(ctx: Canvas, quad: Point[], spread: number) {
  const center = quad.reduce(([x, y], item) => [x + item[0] / 4, y + item[1] / 4], [0, 0])
  const corners: Point[] = quad.map(([x, y]) => [x + (x - center[0]) * spread, y + (y - center[1]) * spread])
  ctx.beginPath()
  for (let i = 0; i < 4; i++) {
    const [x, y] = corners[i]
    const previous = corners[(i + 3) % 4], next = corners[(i + 1) % 4]
    ctx.lineTo(x + (previous[0] - x) * 0.095, y + (previous[1] - y) * 0.045)
    ctx.quadraticCurveTo(x, y, x + (next[0] - x) * 0.095, y + (next[1] - y) * 0.045)
  }
  ctx.closePath()
}

let decorSurface: OffscreenCanvas | undefined

function drawAmphitheatre(ctx: Canvas, index: number, count: number, palette: Record<string, string>) {
  const center = count === 3 ? 1620 : Math.floor(count / 2) * 1080
  const radius = Math.max(center, count * 1080 - center)
  ctx.save()
  ctx.translate(center - index * 1080, 0)
  const backdrop = ctx.createLinearGradient(0, 0, 0, 1920)
  backdrop.addColorStop(0, palette.backgroundStart)
  backdrop.addColorStop(1, palette.backgroundEnd)
  ctx.fillStyle = backdrop
  ctx.fillRect(-radius, 0, 2 * radius, 1920)
  ctx.save()
  ctx.scale(radius / 1400, 1)
  const halo = ctx.createRadialGradient(0, 1680, 0, 0, 1680, 1440)
  halo.addColorStop(0, palette.orange)
  halo.addColorStop(1, palette.orange + '00')
  ctx.fillStyle = halo
  ctx.fillRect(-1400, 0, 2800, 1920)
  ctx.restore()
  for (const offset of [210, 100, 0]) {
    ctx.beginPath()
    ctx.ellipse(0, 1664, radius * .71 + offset, 1534 + offset, 0, 0, Math.PI * 2)
    ctx.strokeStyle = palette.glow
    ctx.globalAlpha = offset ? .045 : .38
    ctx.lineWidth = offset ? 106 : 4
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  const stage = ctx.createLinearGradient(0, 1274, 0, 2110)
  stage.addColorStop(0, palette.glow)
  stage.addColorStop(.42, palette.orange)
  stage.addColorStop(1, palette.backgroundStart)
  ctx.fillStyle = stage
  ctx.shadowColor = palette.glow
  ctx.shadowBlur = 52
  ctx.beginPath()
  ctx.ellipse(0, 2024, radius * 1.2, 750, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

function drawRibbon(ctx: Canvas, index: number, count: number, palette: Record<string, string>) {
  ctx.save()
  ctx.scale(4, 4)
  ctx.translate(-270 * index, 0)
  const gradient = ctx.createLinearGradient(0, 0, count * 270, 400)
  gradient.addColorStop(0, palette.backgroundStart)
  gradient.addColorStop(1, palette.backgroundEnd)
  ctx.fillStyle = gradient
  ctx.fillRect(270 * index, 0, 270, 480)
  const path = ribbonPath(count)
  ctx.beginPath()
  ctx.moveTo(...path[0].start)
  for (const segment of path) ctx.bezierCurveTo(...segment.first, ...segment.second, ...segment.end)
  ctx.lineJoin = 'round'
  ctx.lineWidth = 41
  ctx.strokeStyle = palette.accent
  ctx.stroke()
  ctx.lineWidth = 1.6
  ctx.strokeStyle = palette.secondaryAccent
  ctx.stroke()
  ctx.restore()
}

export function createSeriesScene(ctx: Canvas, id: SeriesTemplateId, project: Project, sources: ReadonlyMap<string, Source>,
  index: number, loadArt: ArtLoader, loadSource: BitmapLoader, wrap: Wrap): FrameScene {
  const layout = resolveSeries(project, id)
  const { tile, texts, slots: phones } = layout.frames[index]
  const base = seriesModel(id)
  const artIndex = index < 4 ? index + 1 : id === 'geometry' ? 4 : 3
  const original = paletteFor(id)
  const palette = projectColors(id, project.series)
  const decorRoles = Object.keys(decorLabels[id])
  const colors = ['backgroundStart', 'backgroundEnd', ...decorRoles].map(role => [role, palette[role]])
  const backgroundChanged = original.backgroundStart !== palette.backgroundStart || original.backgroundEnd !== palette.backgroundEnd
  const decorChanged = decorRoles.some(role => original[role] !== palette[role])
  const localQuad = (phone: Phone) => displayQuad(phone).map(([x, y]): Point => [x - tile.x, y - tile.y])
  const shape = (devices: Phone[], x: number) => devices.map(phone =>
    displayQuad(phone).map(([px, py]) => [Math.round(px - x), Math.round(py)]))
  const targetShape = JSON.stringify(shape(phones.map(slot => slot.phone), tile.x))
  const tilted = id === 'neon-events' || (id === 'red-ribbon' && phones.some(({ phone }) => !phone.displayQuad && phone.rotationDegrees))
  const body = !tilted && base.exports.find(entry => targetShape === JSON.stringify(shape(
    base.phones.filter(phone => phoneTouches(phone, entry)), entry.x)))
  const warnings: RenderWarning[] = []
  const order = seriesLayerOrder(id)
  const numbered = id === 'geometry' || id === 'panorama' || id === 'neon-events'
  const drawLayer = async (layer: typeof order[number]) => {
    if (id === 'acid-accent' && index >= 4 && layer === 'decor') {
      drawAcidExtension(ctx, index, palette)
      return
    }
    if (id === 'gradient-collection' && layout.frames.length > 4) {
      if (layer === 'background') return drawCollectionGradient(ctx, index, layout.frames.length, palette)
      if (layer === 'decor' && index > 0) return drawCollectionCircles(ctx, index, layout.frames.length, palette)
    }
    if (id === 'neon-events' && (layer === 'background' || layer === 'decor')) {
      if (layer === 'background') drawLightTrail(ctx, index, layout.frames.length, palette)
      return
    }
    if (id === 'panorama' && layer !== 'screen') {
      if (layer === 'background') drawAmphitheatre(ctx, index, layout.frames.length, palette)
      if (layer === 'shadow') {
        for (const { phone } of phones) {
          ctx.save()
          roundedQuad(ctx, localQuad(phone), 0)
          ctx.fillStyle = ctx.strokeStyle = palette.line
          ctx.lineWidth = 34
          ctx.shadowColor = '#08092199'
          ctx.shadowBlur = 85
          ctx.shadowOffsetY = 48
          ctx.fill()
          ctx.shadowColor = 'transparent'
          ctx.stroke()
          ctx.restore()
        }
      }
      return
    }
    if (id === 'geometry' && layer !== 'screen') {
      if (layer === 'background') {
        const last = index === layout.frames.length - 1
        const bg = ctx.createLinearGradient(0, 0, 0, 1920)
        bg.addColorStop(0, palette.backgroundStart)
        bg.addColorStop(1, palette.backgroundEnd)
        ctx.fillStyle = last ? bg : [palette.yellow, palette.violet, palette.orange][index % 3]
        ctx.fillRect(0, 0, 1080, 1920)
        // Each pair shares a circle, split exactly at the export boundary.
        const pair = Math.floor(index / 2)
        ctx.fillStyle = pair % 2 ? palette.violet : palette.blue
        ctx.beginPath()
        ctx.arc(index % 2 ? 0 : 1080, (pair % 2 ? .4 : .33) * 1920 + 540, 540, 0, Math.PI * 2)
        ctx.fill()
        if (last) {
          ctx.fillStyle = palette.yellow
          ctx.beginPath()
          ctx.arc(1080, 1920, 626, 0, Math.PI * 2)
          ctx.fill()
        }
      }
      if (layer === 'shadow') {
        for (const { phone } of phones) {
          ctx.save()
          ctx.translate(phone.x - tile.x + phone.width / 2, phone.y + phone.height / 2)
          ctx.rotate(phone.rotationDegrees * Math.PI / 180)
          ctx.shadowColor = '#23142C55'
          ctx.shadowOffsetY = 44
          ctx.shadowBlur = 72
          ctx.fillStyle = palette.line
          ctx.beginPath()
          ctx.roundRect(-phone.width / 2, -phone.height / 2, phone.width, phone.height, phone.cornerRadius ?? 86)
          ctx.fill()
          ctx.restore()
        }
      }
      return
    }
    if (id === 'soft-diagonal') {
      if (layer === 'background') drawTable(ctx, index, layout.frames.length, palette)
      if (layer === 'shadow') {
        for (const { phone } of layout.slots) {
          if (Math.abs(phone.x - tile.x) > 1080) continue
          ctx.save()
          ctx.shadowColor = '#10073788'
          ctx.shadowBlur = 70
          ctx.shadowOffsetX = 36
          ctx.shadowOffsetY = 80
          roundedQuad(ctx, localQuad(phone), .05)
          ctx.fillStyle = '#242137'
          ctx.fill()
          ctx.restore()
        }
      }
      if (layer === 'screen') {
        for (const { phone, frame, key } of phones) {
          const screen = await phoneTexture(phone, frame && sources.get(frame.sourceId), frame?.fit, id, loadSource, false)
          const device = tableCase(screen, palette.accent, Number(key) / (layout.frames.length - 1))
          const projectPoint = projection(localQuad(phone))
          const u = casePadding / screen.width, v = casePadding / screen.height
          projectTexture(ctx, device, [projectPoint(-u, -v), projectPoint(1 + u, -v),
            projectPoint(1 + u, 1 + v), projectPoint(-u, 1 + v)], true)
          screen.width = device.width = 1
        }
      }
      return
    }
    if (id === 'red-ribbon' && (layer === 'background' || layer === 'decor')) {
      if (layer === 'background') drawRibbon(ctx, index, layout.frames.length, palette)
      return
    }
    if (layer === 'background' || layer === 'decor' || ((layer === 'shadow' || layer === 'frame') && body)) {
      const url = seriesArtUrl(id, layer, body && (layer === 'shadow' || layer === 'frame') ? body.frame : artIndex)
      if (!url) return
      const art = await loadArt(url)
      if (layer === 'decor' && decorChanged) {
        if (!decorSurface || decorSurface.width !== art.width || decorSurface.height !== art.height) {
          decorSurface = new OffscreenCanvas(art.width, art.height)
        }
        const decor = decorSurface.getContext('2d', { willReadFrequently: true })!
        decor.clearRect(0, 0, art.width, art.height)
        decor.drawImage(art, 0, 0)
        const image = decor.getImageData(0, 0, art.width, art.height)
        recolorDecor(image.data, original, palette, decorRoles)
        decor.putImageData(image, 0, 0)
        ctx.drawImage(decorSurface, 0, 0)
      } else {
        ctx.drawImage(art, 0, 0)
        if (layer === 'background' && backgroundChanged) {
          const image = ctx.getImageData(0, 0, art.width, art.height)
          recolorBackground(image.data, original, palette)
          ctx.putImageData(image, 0, 0)
        }
      }
      return
    }
    if (layer === 'shadow') {
      for (const { phone } of phones) {
        ctx.save()
        ctx.shadowColor = '#20182966'
        ctx.shadowBlur = 35
        ctx.shadowOffsetY = 25
        if (tilted) {
          ctx.translate(phone.x - tile.x + phone.width / 2, phone.y + phone.height / 2)
          ctx.rotate(phone.rotationDegrees * Math.PI / 180)
          ctx.beginPath()
          ctx.roundRect(-phone.width / 2, -phone.height / 2, phone.width, phone.height, phone.cornerRadius ?? 96)
          ctx.fillStyle = '#17191E'
          ctx.fill()
          ctx.restore()
          continue
        }
        roundedQuad(ctx, localQuad(phone), 0.065)
        const metal = ctx.createLinearGradient(0, 0, 1080, 1920)
        metal.addColorStop(0, '#9CAAAF')
        metal.addColorStop(0.5, '#263338')
        metal.addColorStop(1, '#607178')
        ctx.fillStyle = metal
        ctx.fill()
        ctx.restore()
      }
    }
    if (layer === 'screen') {
      for (const { phone, frame } of phones) {
        const source = frame && sources.get(frame.sourceId)
        const texture = await phoneTexture(phone, source, frame?.fit, id, loadSource, project.id === demoId)
        projectTexture(ctx, texture, localQuad(phone), Boolean(phone.displayQuad))
        texture.width = 1
        texture.height = 1
      }
    }
  }
  const drawTexts = async () => {
    for (const { index: textIndex, text } of texts) {
      const value = project.series.v3?.texts?.[String(textIndex)] ?? (project.id === demoId ? text.value : '')
      if (!value) continue
      if (text.font === 'Lora') await loadLora()
      const field = text.kind === 'subtitle' ? 'sideText' : 'title'
      const color = palette[textColorRole(text)]
      const centered = text.align === 'center'
      const right = text.align === 'right'
      const x = text.x - tile.x + (centered ? text.width / 2 : right ? text.width : 0)
      ctx.save()
      ctx.font = `${text.weight} ${text.fontSize}px ${fonts[text.font as keyof typeof fonts] ?? fonts['Noto Sans']}`
      ctx.textAlign = centered ? 'center' : right ? 'right' : 'left'
      ctx.textBaseline = 'alphabetic'
      const lines = wrap(value.replace(/\r\n?/g, '\n'), text.width, line => ctx.measureText(line).width)
      const ascender = ctx.measureText('Ё').actualBoundingBoxAscent
      const y = text.y + ascender
      const stride = text.fontSize * text.lh
      const visible = lines.slice(0, text.maxLines ?? 2)
      const ink = visible.map((line, i) => inkBounds(ctx.measureText(line), x, y + i * stride))
      const clip = { x: text.x - tile.x, y: text.y, width: text.width, height: text.height }
      if (lines.length > visible.length || ink.some(rect => rect.y + rect.height > text.y + text.height || rect.width > text.width)) {
        warnings.push({ code: 'TEXT_CLIPPED', params: { field, zone: textIndex }, bounds: clip })
      }
      ctx.beginPath()
      ctx.rect(clip.x, clip.y, clip.width, clip.height)
      ctx.clip()
      ctx.fillStyle = color
      visible.forEach((line, i) => {
        if (id === 'neon-events' && index === 1 && field === 'title' && i === 1) ctx.fillStyle = palette.secondaryAccent
        ctx.fillText(line, x, y + i * stride)
      })
      ctx.restore()
    }
    const frameTags = (layout.tags ?? []).filter(tag => tag.x >= tile.x && tag.x < tile.x + tile.width)
    const tags = frameTags.length ? frameTags : [{ x: tile.x + 72, y: 64, text: '', size: 36, fontWeight: 750 }]
    for (const tag of tags) {
      if (tag.x < tile.x || tag.x >= tile.x + tile.width) continue
      const name = project.id === demoId ? tag.text : project.series.appName
      const label = id === 'soft-diagonal' && name ? name + '  /  ' + String(index + 1).padStart(2, '0') : name
      if (!label && !numbered) continue
      ctx.save()
      ctx.font = `${tag.fontWeight ?? 750} ${tag.size ?? 36}px ${fonts['Noto Sans']}`
      ctx.textBaseline = 'top'
      ctx.textAlign = tag.right ? 'right' : 'left'
      ctx.fillStyle = palette.appLabel
      ctx.fillText(label, tag.x - tile.x, tag.y, numbered ? 700 : 900)
      if (numbered) {
        ctx.textAlign = 'right'
        ctx.font = '40px ' + typography.families.mono
        ctx.fillText([index + 1, layout.frames.length].map(n => String(n).padStart(2, '0')).join(' / '), 1004, tag.y)
      }
      ctx.restore()
    }
  }
  const textAt = order.indexOf('text')
  return {
    layers: order.map(layer => layer === 'text' ? drawTexts : () => drawLayer(layer)),
    warnings,
    base: textAt > 0 && textAt === order.lastIndexOf('text') ? {
      key: JSON.stringify([project.template, tile, index, artIndex, colors, layout.frames.length,
        phones.map(({ phone, frame }) => [phone, frame?.sourceId, frame?.fit])]),
      layerCount: textAt,
    } : undefined,
  }
}
