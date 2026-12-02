import type { Rect } from './model'

const linear = Array.from({ length: 256 }, (_, channel) => {
  const value = channel / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
})

export function luminance(r: number, g: number, b: number) {
  return 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b]
}

export function contrastingInk(minimum: number, maximum: number) {
  const dark = (minimum + 0.05) / 0.05
  const light = 1.05 / (maximum + 0.05)
  if (Math.max(dark, light) < 4.5) return { color: '#ffffff', backdrop: '#17231f' }
  return { color: light >= dark ? '#ffffff' : '#000000', backdrop: null }
}

export function intersect(box: Rect, bounds: Rect) {
  const x = Math.max(box.x, bounds.x)
  const y = Math.max(box.y, bounds.y)
  const right = Math.min(box.x + box.width, bounds.x + bounds.width)
  const bottom = Math.min(box.y + box.height, bounds.y + bounds.height)
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null
}

export function inkBounds(metrics: TextMetrics, x: number, y: number): Rect {
  return {
    x: x - metrics.actualBoundingBoxLeft, y: y - metrics.actualBoundingBoxAscent,
    width: metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight,
    height: metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent,
  }
}

export function readableInk(
  ctx: OffscreenCanvasRenderingContext2D, original: string, adapt: boolean,
  ink: Rect[], clip: Rect, padding: number, preferred?: string,
) {
  if (!adapt && !preferred) return original
  let minimum = 1
  let maximum = 0
  const canvas = { x: 0, y: 0, width: ctx.canvas.width, height: ctx.canvas.height }
  const lines = ink.filter(rect => rect.width > 0 && rect.height > 0)
    .map(rect => intersect(rect, clip)).filter(rect => rect !== null)
  if (!lines.length) return preferred ?? original
  for (const rect of lines) {
    const x = Math.floor(rect.x)
    const y = Math.floor(rect.y)
    const sample = intersect({
      x, y, width: Math.ceil(rect.x + rect.width) - x, height: Math.ceil(rect.y + rect.height) - y,
    }, canvas)
    if (!sample) continue
    // Sample the flattened gradient, art and any phone pixels that reach the text.
    const rgba = ctx.getImageData(sample.x, sample.y, sample.width, sample.height).data
    for (let i = 0; i < rgba.length; i += 4) {
      const value = luminance(rgba[i], rgba[i + 1], rgba[i + 2])
      minimum = Math.min(minimum, value)
      maximum = Math.max(maximum, value)
    }
  }
  let { color, backdrop } = contrastingInk(minimum, maximum)
  if (preferred) {
    color = preferred
    const value = Number.parseInt(preferred.slice(1), 16)
    const inkLum = luminance(value >> 16, (value >> 8) & 255, value & 255)
    const against = Math.min(maximum, Math.max(minimum, inkLum))
    const contrast = (Math.max(against, inkLum) + 0.05) / (Math.min(against, inkLum) + 0.05)
    if (contrast >= 4.5) backdrop = null
    else backdrop = (inkLum + 0.05) / 0.05 >= 1.05 / (inkLum + 0.05) ? '#000000' : '#ffffff'
  }
  if (backdrop) {
    ctx.fillStyle = backdrop
    for (const rect of lines) {
      const padded = intersect({
        x: rect.x - padding, y: rect.y - padding, width: rect.width + padding * 2, height: rect.height + padding * 2,
      }, clip)!
      ctx.fillRect(padded.x, padded.y, padded.width, padded.height)
    }
  }
  return color
}
