import { fonts, fontUrl, typography } from '../templates/templates'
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
export function fieldText(text: string, warn: () => void) {
  let unsupported = false
  const result = graphemes(normalize(text)).map(item => {
    if ([...item].every(char => supported.has(char.codePointAt(0)!))) return item
    unsupported = true
    return typography.unsupportedGlyph
  }).join('')
  if (unsupported) warn()
  return result
}
