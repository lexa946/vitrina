import rules from '../../assets/templates/manifests/render-v1.json'
import type { Rect } from '../model'

export type Dimensions = { width: number; height: number }
export const cropAspect = rules.callout.imageWidth / rules.callout.imageHeight
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export function cropRect(source: Dimensions, centerX: number, centerY: number, scale: number): Rect {
  const width = Math.min(source.width, source.height * cropAspect) * clamp(scale, 0.05, 1)
  const height = width / cropAspect
  const w = Math.min(1, width / source.width)
  const h = Math.min(1, height / source.height)
  return { x: clamp(centerX - w / 2, 0, 1 - w), y: clamp(centerY - h / 2, 0, 1 - h), width: w, height: h }
}

export function cropScale(source: Dimensions, rect: Rect) {
  return rect.width * source.width / Math.min(source.width, source.height * cropAspect)
}

export function validCrop(rect: Rect, source: Dimensions) {
  const { x, y, width, height } = rect
  const epsilon = 1e-8
  const aspect = width * source.width / (height * source.height)
  return [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0 &&
    x + width <= 1 + epsilon && y + height <= 1 + epsilon && Math.abs(aspect - cropAspect) < epsilon
}
