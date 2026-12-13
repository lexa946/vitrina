import manifests from '../../assets/templates/manifests/index-v3.json'
import red from '../../assets/templates/red-ribbon/layout.json'
import diagonal from '../../assets/templates/soft-diagonal/layout.json'
import geometry from '../../assets/templates/geometry/layout.json'
import gradient from '../../assets/templates/gradient-collection/layout.json'
import acid from '../../assets/templates/acid-accent/layout.json'
import neon from '../../assets/templates/neon-events/layout.json'
import panorama from '../../assets/templates/panorama/layout.json'
import { outputCount, type PaletteVariant, type Project, type Rect } from '../model'
import { presets } from './presets'
import type { SeriesTemplateId } from './template-registry'

export type Point = readonly [number, number]
export type Phone = Rect & {
  source: string; rotationDegrees: number; displayQuad?: number[][] | null; screenInset?: number
  safeAreaInset?: number; cornerRadius?: number; depth?: number; bodyDepth?: number; filter?: string
  yawDegrees?: number; pitchDegrees?: number
}
type Text = Rect & {
  kind: string; value: string; font: string; fontSize: number; weight: number; lh: number
  maxLines?: number; align?: string; tone?: string
}
type Tag = { x: number; y: number; text: string; size?: number; fontWeight?: number; right?: boolean }

export function textColorRole(text: Pick<Text, 'kind' | 'tone'>) {
  if (text.kind === 'subtitle') return 'subtitle'
  return text.tone === 'dark' ? 'secondaryHeading' : 'heading'
}

export function seriesTextColors(preset: Record<string, string>, overrides: Record<string, string>) {
  const heading = overrides.heading ?? preset.heading
  return {
    heading, subtitle: overrides.subtitle ?? preset.subtitle,
    secondaryHeading: overrides.secondaryHeading ?? preset.backgroundStart,
    appLabel: overrides.appLabel ?? heading,
  }
}
type Tile = Rect & { frame: number; role?: string }
type Model = {
  exports: Tile[]; omitted: (Rect & { between: number[] })[]; phones: Phone[]; texts: Text[]; tags?: Tag[]
}
type Manifest = {
  models?: Model[]
  palettes?: { roles: string[]; primary: string[]; alternative: string[] }
  editable?: string[]
  palette?: Record<string, string>
  variantLayouts?: Model[]
  layerOrder: string[]
}

const layouts: Record<SeriesTemplateId, Manifest> = {
  'red-ribbon': red, 'soft-diagonal': diagonal, geometry, 'gradient-collection': gradient, 'acid-accent': acid, panorama, 'neon-events': neon,
}
const paperAlternatives: Record<'geometry' | 'panorama', Record<string, string>> = {
  geometry: { paper: '#EDF4ED', paperEnd: '#DCEADC', ink: '#1B4239', sub: '#456758', violet: '#5579C5', orange: '#C34E77', yellow: '#E1A94D', blue: '#5BB59A', line: '#809D8C' },
  panorama: { paper: '#F8F3FF', paperEnd: '#EDE4F4', ink: '#3F2B51', sub: '#675878', orange: '#AA46BD', glow: '#E39DCD', line: '#A88AB1' },
}
const paperRoles: Record<string, string> = { backgroundStart: 'paper', backgroundEnd: 'paperEnd', heading: 'ink', subtitle: 'sub' }

export const seriesCatalog = manifests.map(item => ({ id: item.id as SeriesTemplateId, name: item.title }))
export const seriesLayerOrder = (id: SeriesTemplateId) => layouts[id].layerOrder

export const decorLabels: Record<SeriesTemplateId, Record<string, string>> = {
  'red-ribbon': { accent: 'Лента', secondaryAccent: 'Линия на ленте' },
  'acid-accent': { accent: 'Волна', secondaryAccent: 'Линия на волне' },
  'soft-diagonal': { accent: 'Линия и круги', secondaryAccent: 'Свечение' },
  'gradient-collection': { accent: 'Галочка и звёзды на обложке', secondaryAccent: 'Карточки и круги' },
  'neon-events': { accent: 'Орбиты и свечение' },
  panorama: { orange: 'Лента', glow: 'Линия на ленте', line: 'Точки и пунктир' },
  geometry: { violet: 'Фигуры на заднем плане', orange: 'Боковые фигуры', yellow: 'Полукруги в кадрах 1 и 3',
    blue: 'Фигуры на переднем плане', line: 'Линия в кадре 3' },
}

const bakedLineColors: Partial<Record<SeriesTemplateId, Record<string, string>>> = {
  'red-ribbon': { secondaryAccent: '#A54156' },
  'acid-accent': { secondaryAccent: '#6B8F3B' },
  geometry: { line: '#29233E' },
}

export function paletteFor(id: SeriesTemplateId, variant: PaletteVariant = 'primary'): Record<string, string> {
  if (variant !== 'primary' && variant !== 'alternative') {
    const preset: Record<string, string> = presets[variant]
    return Object.fromEntries(Object.keys(paletteFor(id)).map(role => [role, preset[role]]))
  }
  const { palettes, palette } = layouts[id]
  const lines = variant === 'primary' ? bakedLineColors[id] : undefined
  if (palettes) return { ...Object.fromEntries(palettes.roles.map((role, i) => [role, palettes[variant][i]])), ...lines }
  const colors = variant === 'alternative' ? paperAlternatives[id as 'geometry' | 'panorama'] : palette!
  return { ...Object.fromEntries(Object.entries(colors).map(([role, color]) =>
    [Object.keys(paperRoles).find(key => paperRoles[key] === role) ?? role, color])), ...lines }
}

function translate<T extends { x: number }>(item: T, dx: number) {
  return { ...item, x: item.x + dx }
}

const modelCache = new Map<string, Model>()

export function seriesModel(id: SeriesTemplateId, count = 4): Model {
  const key = `${id}:${count}`
  const cached = modelCache.get(key)
  if (cached) return cached
  const model = buildSeriesModel(id, count)
  modelCache.set(key, model)
  return model
}

function buildSeriesModel(id: SeriesTemplateId, count: number): Model {
  const manifest = layouts[id]
  if (manifest.models) {
    const model = manifest.models.find(item => item.exports.length === count)
    if (model) return model
    const long = manifest.models.at(-1)!
    return { ...long, exports: long.exports.slice(0, count), omitted: long.omitted.filter(gap => gap.between[1] <= count),
      phones: long.phones.filter(phone => phone.x < long.exports[count - 1].x + 1080),
      texts: long.texts.filter(item => item.x < long.exports[count - 1].x + 1080) }
  }
  const base = manifest as Manifest & Model
  if (count === 4) return base
  if (count < 6) {
    const variant = base.variantLayouts!.find(item => item.exports.length === count)!
    // The short Panorama's slanted devices reuse the base design's display plane at a new position and size.
    const phones = variant.phones.map(phone => {
      if (phone.displayQuad || (!phone.yawDegrees && !phone.pitchDegrees)) return phone
      const original = base.phones.find(item => item.source === phone.source && item.displayQuad &&
        item.yawDegrees === phone.yawDegrees && item.pitchDegrees === phone.pitchDegrees)
      if (!original?.displayQuad) return phone
      return { ...phone, displayQuad: original.displayQuad.map(([x, y]) => [
        phone.x + (x - original.x) * phone.width / original.width,
        phone.y + (y - original.y) * phone.height / original.height,
      ]) }
    })
    return { ...variant, phones }
  }
  const model = seriesModel(id, 5)
  const last = model.exports.at(-1)!
  const gap = id === 'panorama' ? 52 : 0
  const extra = Array.from({ length: count - 5 }, (_, i) => (i + 1) * (last.width + gap))
  return {
    exports: [...model.exports, ...extra.map((dx, i) => ({ ...translate(last, dx), frame: i + 6 }))],
    omitted: [...model.omitted, ...extra.flatMap((dx, i) => gap ? [{
      between: [i + 5, i + 6], x: last.x + dx - gap, y: 0, width: gap, height: last.height,
    }] : [])],
    phones: [...model.phones, ...extra.map(dx => translate(model.phones.at(-1)!, dx))],
    texts: [...model.texts, ...extra.flatMap(dx => model.texts.filter(item => item.x >= last.x).map(item => translate(item, dx)))],
    tags: model.tags,
  }
}

export function displayQuad(phone: Phone): Point[] {
  if (phone.displayQuad) return phone.displayQuad.map(([x, y]) => [x, y])
  const inset = phone.safeAreaInset ?? phone.screenInset ?? 16
  const angle = phone.rotationDegrees * Math.PI / 180
  const w = phone.width / 2 - inset, h = phone.height / 2 - inset
  const cx = phone.x + phone.width / 2, cy = phone.y + phone.height / 2
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [
    cx + x * Math.cos(angle) - y * Math.sin(angle), cy + x * Math.sin(angle) + y * Math.cos(angle),
  ])
}

export function textZones(model: Model, tile: Tile) {
  return model.texts.map((text, index) => ({ text, index }))
    .filter(({ text }) => text.x >= tile.x && text.x < tile.x + tile.width)
}

export function phoneTouches(phone: Phone, tile: Tile) {
  const xs = displayQuad(phone).map(point => point[0])
  return Math.min(...xs) < tile.x + tile.width && Math.max(...xs) > tile.x
}

export function sourceSlots(project: Pick<Project, 'template' | 'series' | 'frames'>, id: SeriesTemplateId, model = seriesModel(id, outputCount(project))) {
  const explicit = project.series.v3?.slots ?? {}
  const renderIds = new Set(model.phones.map((_, i) => String(i)))
  const used = new Set(Object.entries(explicit).filter(([key]) => renderIds.has(key)).map(([, value]) => value))
  const available = project.frames.filter(frame => !used.has(frame.id))
  return model.phones.map((phone, index) => {
    const key = String(index)
    const frame = project.frames.find(item => item.id === explicit[key]) ?? available.shift()
    return { key, phone, frame, tiles: model.exports.filter(tile => phoneTouches(phone, tile)).map(tile => tile.frame) }
  })
}

export function resolveSeries(project: Pick<Project, 'template' | 'series' | 'frames'>, id: SeriesTemplateId) {
  const model = seriesModel(id, outputCount(project))
  const slots = sourceSlots(project, id, model)
  return { slots, tags: model.tags, frames: model.exports.map(tile => ({
    id: `output-${tile.frame}`, tile, texts: textZones(model, tile), slots: slots.filter(slot => slot.tiles.includes(tile.frame)),
  })) }
}

export type SourceSlot = ReturnType<typeof sourceSlots>[number]

export const slotNumbers = (slot: SourceSlot) => slot.tiles.map(number => String(number).padStart(2, '0')).join('–')

export function assignSlot(project: Project, id: SeriesTemplateId, key: string, value: string) {
  const slots = sourceSlots(project, id)
  const current = slots.find(slot => slot.key === key)?.frame?.id
  const assigned = Object.fromEntries(slots.flatMap(slot => slot.frame ? [[slot.key, slot.frame.id]] : []))
  for (const [slot, frame] of Object.entries(assigned)) if (frame === value) {
    if (current) assigned[slot] = current
    else delete assigned[slot]
  }
  assigned[key] = value
  return assigned
}
