export function ribbonFocus(count: number) {
  return Math.floor(count / 2)
}

type Point = [number, number]

// Uniform cubic B-spline in continuous series coordinates (270 × 480 per slide).
export function ribbonPath(count: number) {
  const focus = ribbonFocus(count)
  const mid = focus * 270, end = count * 270
  const points: Point[] = [[-330, 260], [-155, 350]]
  for (let i = 0; i < focus; i++) {
    const x = i * 270
    points.push([x, 295 + 55 * Math.cos(i * 2.2)], [x + 135, i === focus - 1 ? 288 : 258 + 34 * Math.sin(i * 2.5)])
  }
  points.push([mid + 8, 234], [mid + 142, 224], [mid + 192, 293], [mid + 121, 423],
    [mid + 23, 426], [mid + 22, 336], [mid + 110, 317], [mid + 233, 443])
  for (let i = focus + 1; i < count; i++) {
    points.push([i * 270 + 65, 382], [i * 270 + 163, i === count - 1 ? 277 : i % 2 ? 227 : 274])
  }
  points.push([end + 12, 407], [end + 166, 375], [end + 330, 220])
  const knot = (a: Point, b: Point, c: Point): Point =>
    [(a[0] + 4 * b[0] + c[0]) / 6, (a[1] + 4 * b[1] + c[1]) / 6]
  const third = (a: Point, b: Point): Point => [(2 * a[0] + b[0]) / 3, (2 * a[1] + b[1]) / 3]
  return points.slice(1, -2).map((b, i) => {
    const c = points[i + 2]
    return { start: knot(points[i], b, c), first: third(b, c), second: third(c, b), end: knot(b, c, points[i + 3]) }
  })
}
