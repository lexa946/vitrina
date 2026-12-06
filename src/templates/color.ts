import { gradientStops } from './templates'

function linear(value: number) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function lab(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => linear(Number.parseInt(hex.slice(i, i + 2), 16) / 255))
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ]
}

function rgb(lightness: number, a: number, b: number) {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.2914855480 * b) ** 3
  return [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ]
}

export function overrideGradient(id: string, first: string) {
  const original = gradientStops(id)
  const [l, a, b] = lab(first)
  const lightness = Math.min(1, Math.max(0, l + lab(original.last)[0] - lab(original.first)[0]))
  let low = 0
  let high = 1
  for (let i = 0; i < 20; i++) {
    const midpoint = (low + high) / 2
    // Scale both coordinates equally to reduce OKLCH chroma at fixed hue.
    if (rgb(lightness, a * midpoint, b * midpoint).every(channel => channel >= 0 && channel <= 1)) low = midpoint
    else high = midpoint
  }
  const last = rgb(lightness, a * low, b * low).map(channel => {
    const bounded = Math.min(1, Math.max(0, channel))
    const encoded = bounded <= 0.0031308 ? 12.92 * bounded : 1.055 * bounded ** (1 / 2.4) - 0.055
    return Math.round(255 * encoded).toString(16).padStart(2, '0')
  }).join('')
  return { first: first.toUpperCase(), last: `#${last.toUpperCase()}` }
}
