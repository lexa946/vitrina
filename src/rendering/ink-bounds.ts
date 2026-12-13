import type { Rect } from '../model'

export function inkBounds(metrics: TextMetrics, x: number, y: number): Rect {
  return {
    x: x - metrics.actualBoundingBoxLeft, y: y - metrics.actualBoundingBoxAscent,
    width: metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight,
    height: metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent,
  }
}
