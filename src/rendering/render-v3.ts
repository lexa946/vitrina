import type { FrameScene } from './frame-scene'
import { defaultPlacement, fullRect, paletteOverrides, type MainFit, type Project, type Source } from '../model'
import type { RenderWarning } from './render-warning'
import { readableInk, inkBounds } from './text-contrast'
import { contain, demoId, typography, v3ArtUrl } from '../templates/templates'
import { templateKey, type V3TemplateId } from '../templates/template-registry'
import { displayQuad, paletteFor, phoneTouches, resolveV3, v3LayerOrder, v3Model, type Phone, type Point } from '../templates/v3-layout'
import loraUrl from '../../assets/templates/licenses/Lora-Variable.ttf?url'

type Canvas = OffscreenCanvasRenderingContext2D
type BitmapLoader = (source: Source) => Promise<ImageBitmap>
type ArtLoader = (url: string) => Promise<ImageBitmap>
type Wrap = (text: string, width: number, measure: (text: string) => number) => string[]
const fonts = { 'Noto Sans': typography.families.sans, Lora: 'Vitrina Lora' }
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
  id: V3TemplateId, loadSource: BitmapLoader, demo: boolean) {
  const inset = phone.safeAreaInset ?? phone.screenInset ?? 16
  const width = Math.round(phone.width - inset * 2), height = Math.round(phone.height - inset * 2)
  const texture = new OffscreenCanvas(width, height)
  const ctx = texture.getContext('2d')!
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

const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
let recolorCache: { key: string; table: Float32Array } | undefined

function recolor(ctx: Canvas, original: Record<string, string>, palette: Record<string, string>) {
  const key = JSON.stringify([original, palette])
  if (recolorCache?.key !== key) {
    const roles = Object.keys(original).filter(role => role !== 'heading' && role !== 'subtitle')
    const swatches = roles.map(role => {
      const base = rgb(original[role]), color = rgb(palette[role])
      return { base, delta: color.map((value, i) => value - base[i]) }
    })
    const table = new Float32Array(32 ** 3 * 3)
    for (let r = 0; r < 32; r++) for (let g = 0; g < 32; g++) for (let b = 0; b < 32; b++) {
      const i = ((r * 32 + g) * 32 + b) * 3
      let total = 0
      for (const { base, delta } of swatches) {
        const distance = (base[0] - (r * 8 + 4)) ** 2 + (base[1] - (g * 8 + 4)) ** 2 + (base[2] - (b * 8 + 4)) ** 2
        const weight = 1 / (distance + 300) ** 2
        for (let c = 0; c < 3; c++) table[i + c] += delta[c] * weight
        total += weight
      }
      for (let c = 0; c < 3; c++) table[i + c] /= total
    }
    recolorCache = { key, table }
  }
  const image = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)
  const { data } = image
  const { table } = recolorCache
  for (let p = 0; p < data.length; p += 4) {
    const i = (((data[p] >> 3) * 32 + (data[p + 1] >> 3)) * 32 + (data[p + 2] >> 3)) * 3
    data[p] += table[i]
    data[p + 1] += table[i + 1]
    data[p + 2] += table[i + 2]
  }
  ctx.putImageData(image, 0, 0)
}

export function createV3Scene(ctx: Canvas, id: V3TemplateId, project: Project, sources: ReadonlyMap<string, Source>,
  index: number, loadArt: ArtLoader, loadSource: BitmapLoader, wrap: Wrap): FrameScene {
  const layout = resolveV3(project, id)
  const { tile, texts, slots: phones } = layout.frames[index]
  const base = v3Model(id)
  const artIndex = index < 4 ? index + 1 : id === 'geometry' ? 4 : id === 'panorama' ? 2 : 3
  const original = paletteFor(id)
  const overrides = paletteOverrides(project.series.v3)
  const palette = { ...paletteFor(id, project.series.v3?.palette), ...overrides }
  const colorChanges = Object.keys(original).some(role => role !== 'heading' && role !== 'subtitle' && original[role] !== palette[role])
  const localQuad = (phone: Phone) => displayQuad(phone).map(([x, y]): Point => [x - tile.x, y - tile.y])
  const shape = (devices: Phone[], x: number) => devices.map(phone =>
    displayQuad(phone).map(([px, py]) => [Math.round(px - x), Math.round(py)]))
  const targetShape = JSON.stringify(shape(phones.map(slot => slot.phone), tile.x))
  const body = base.exports.find(entry => targetShape === JSON.stringify(shape(
    base.phones.filter(phone => phoneTouches(phone, entry)), entry.x)))
  const warnings: RenderWarning[] = []
  const order = v3LayerOrder(id)
  const drawLayer = async (layer: typeof order[number]) => {
    if (id === 'neon-events') {
      if (layer === 'background') {
        const bg = ctx.createLinearGradient(0, 0, 1080, 1920)
        bg.addColorStop(0, palette.backgroundStart)
        bg.addColorStop(1, palette.backgroundEnd)
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, 1080, 1920)
        for (const [x, y, radius, color] of [[250, 900, 850, palette.accent], [850, 1500, 700, palette.heading]] as const) {
          const glow = ctx.createRadialGradient(x, y, 0, x, y, radius)
          glow.addColorStop(0, color + '88')
          glow.addColorStop(1, color + '00')
          ctx.fillStyle = glow
          ctx.fillRect(0, 0, 1080, 1920)
        }
        return
      }
      if (layer === 'decor' || layer === 'frame') return
      if (layer === 'shadow') {
        for (const { phone } of phones) {
          ctx.save()
          ctx.shadowColor = '#000000aa'
          ctx.shadowBlur = 55
          ctx.shadowOffsetY = 24
          roundedQuad(ctx, localQuad(phone), 0.075)
          const metal = ctx.createLinearGradient(0, 0, 1080, 500)
          metal.addColorStop(0, '#f4f4f8')
          metal.addColorStop(0.35, '#77798a')
          metal.addColorStop(0.7, '#d7d9e3')
          metal.addColorStop(1, '#464655')
          ctx.fillStyle = metal
          ctx.fill()
          ctx.restore()
        }
        return
      }
    }
    if (layer === 'background' || layer === 'decor' || ((layer === 'shadow' || layer === 'frame') && body)) {
      const url = v3ArtUrl(id, layer, body && (layer === 'shadow' || layer === 'frame') ? body.frame : artIndex)
      if (url) ctx.drawImage(await loadArt(url), 0, 0)
      if (layer === 'decor' && colorChanges) recolor(ctx, original, palette)
      return
    }
    if (layer === 'shadow') {
      for (const { phone } of phones) {
        ctx.save()
        ctx.shadowColor = '#20182966'
        ctx.shadowBlur = 35
        ctx.shadowOffsetY = 25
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
        if (id === 'neon-events' && index === 2 && source) {
          ctx.save()
          ctx.shadowColor = '#000000bb'
          ctx.shadowBlur = 30
          ctx.fillStyle = '#b6a9c5'
          ctx.beginPath()
          ctx.roundRect(65, 645, 950, 440, 26)
          ctx.fill()
          ctx.shadowBlur = 0
          ctx.beginPath()
          ctx.roundRect(73, 653, 934, 424, 20)
          ctx.clip()
          ctx.drawImage(texture, 0, texture.height * 0.25, texture.width, texture.width * 424 / 934, 73, 653, 934, 424)
          ctx.restore()
        }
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
      const role = text.kind === 'subtitle' ? 'subtitle' : 'heading'
      const color = palette[role]
      const centered = text.align === 'center'
      const x = text.x - tile.x + (centered ? text.width / 2 : 0)
      ctx.save()
      ctx.font = `${text.weight} ${text.fontSize}px ${fonts[text.font as keyof typeof fonts] ?? fonts['Noto Sans']}`
      ctx.textAlign = centered ? 'center' : 'left'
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
      ctx.fillStyle = readableInk(ctx, text.tone === 'dark' ? palette.backgroundStart : color,
        colorChanges, ink, clip, 6, overrides[role])
      visible.forEach((line, i) => ctx.fillText(line, x, y + i * stride))
      ctx.restore()
    }
    for (const tag of layout.tags ?? []) {
      if (tag.x < tile.x || tag.x >= tile.x + tile.width) continue
      const label = project.id === demoId ? tag.text : project.series.appName
      if (!label) continue
      ctx.save()
      ctx.font = `${tag.fontWeight ?? 750} ${tag.size ?? 36}px ${fonts['Noto Sans']}`
      ctx.textBaseline = 'top'
      ctx.textAlign = tag.right ? 'right' : 'left'
      ctx.fillStyle = palette.heading
      ctx.fillText(label, tag.x - tile.x, tag.y, 900)
      ctx.restore()
    }
  }
  const textAt = order.indexOf('text')
  const colors = Object.entries(palette).filter(([role]) => role !== 'heading' && role !== 'subtitle')
  return {
    layers: order.map(layer => layer === 'text' ? drawTexts : () => drawLayer(layer)),
    warnings,
    base: textAt > 0 && textAt === order.lastIndexOf('text') ? {
      key: JSON.stringify([project.template, tile, index, artIndex, colors,
        phones.map(({ phone, frame }) => [phone, frame?.sourceId, frame?.fit])]),
      layerCount: textAt,
    } : undefined,
  }
}
