import type { Placement, Rect, Source } from './project-types'

export const fullRect: Rect = { x: 0, y: 0, width: 1, height: 1 }
export const defaultPlacement: Placement = { zoom: 1, offsetX: 0, offsetY: 0 }

export const validPlacement = ({ zoom, offsetX, offsetY }: Placement) =>
  Number.isFinite(zoom) && zoom >= 1 && zoom <= 3 &&
  Number.isFinite(offsetX) && Math.abs(offsetX) <= 1 && Number.isFinite(offsetY) && Math.abs(offsetY) <= 1

export const containsRect = (outer: Rect, inner: Rect) => {
  const epsilon = 1e-8
  return inner.x >= outer.x - epsilon && inner.y >= outer.y - epsilon &&
    inner.x + inner.width <= outer.x + outer.width + epsilon && inner.y + inner.height <= outer.y + outer.height + epsilon
}

export function validFitRect(rect: Rect, source: Pick<Source, 'width' | 'height'>) {
  return Object.values(rect).every(Number.isFinite) && rect.x >= 0 && rect.y >= 0 &&
    rect.width * source.width >= 1 - 1e-8 && rect.height * source.height >= 1 - 1e-8 &&
    containsRect(fullRect, rect)
}
