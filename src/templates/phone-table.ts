import type { Phone } from './series-layout'

const tilt = 20 * Math.PI / 180
const turn = -6 * Math.PI / 180
const unit = 1080 / 100
const width = 72
const height = width * 16 / 9

// Project every screen from the same tabletop, anchoring its edge next to the caption.
export function tablePhone(index: number, count: number, source: string): Phone {
  const lower = index % 2 === 0
  const center = count * 50
  const distance = count * 400
  const y = (lower ? 66 : 104) - 960 / unit
  const py = y / (Math.cos(tilt) + y * Math.sin(tilt) / distance)
  const px = (index * 100 + (lower ? 42 : 58) - center) * (1 - py * Math.sin(tilt) / distance)
  const displayQuad = [[0, 0], [width, 0], [width, height], [0, height]].map(([u, v]) => {
    const dx = u - width / 2, dy = v - (lower ? 0 : height)
    const x = px + dx * Math.cos(turn) - dy * Math.sin(turn)
    const h = py + dx * Math.sin(turn) + dy * Math.cos(turn)
    const scale = unit / (1 - h * Math.sin(tilt) / distance)
    return [center * unit + x * scale, 960 + h * Math.cos(tilt) * scale]
  })
  return { source, x: index * 1080, y: 0, width: 810, height: 1440, screenInset: 0,
    cornerRadius: 62, rotationDegrees: -6, displayQuad }
}
