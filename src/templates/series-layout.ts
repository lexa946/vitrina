import manifests from '../../assets/templates/manifests/index-v3.json'
import red from '../../assets/templates/red-ribbon/layout.json'
import diagonal from '../../assets/templates/soft-diagonal/layout.json'
import geometry from '../../assets/templates/geometry/layout.json'
import gradient from '../../assets/templates/gradient-collection/layout.json'
import acid from '../../assets/templates/acid-accent/layout.json'
import neon from '../../assets/templates/neon-events/layout.json'
import panorama from '../../assets/templates/panorama/layout.json'
import { outputCount } from '../project-query'
import type { PaletteVariant, Project, Rect } from '../project-types'
import { presets } from './presets'
import { ribbonFocus } from './red-ribbon'
import { tablePhone } from './phone-table'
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
  models: Model[]
  palettes: { roles: string[]; primary: string[]; alternative: string[] }
  editable?: string[]
  layerOrder: string[]
}

const layouts: Record<SeriesTemplateId, Manifest> = {
  'red-ribbon': red, 'soft-diagonal': diagonal, geometry, 'gradient-collection': gradient, 'acid-accent': acid, panorama, 'neon-events': neon,
}
export const seriesCatalog = manifests.map(item => ({ id: item.id as SeriesTemplateId, name: item.title }))
export const seriesLayerOrder = (id: SeriesTemplateId) => layouts[id].layerOrder

export const decorLabels: Record<SeriesTemplateId, Record<string, string>> = {
  'red-ribbon': { accent: 'Лента', secondaryAccent: 'Линия на ленте' },
  'acid-accent': { accent: 'Волна', secondaryAccent: 'Линия на волне' },
  'soft-diagonal': { accent: 'Корпус', secondaryAccent: 'Подсветка' },
  'gradient-collection': { accent: 'Галочка и звёзды на обложке', secondaryAccent: 'Карточки и круги' },
  'neon-events': { accent: 'Начало следа', secondaryAccent: 'Петля и акценты' },
  panorama: { orange: 'Сцена', glow: 'Подсветка', line: 'Рамка телефона' },
  geometry: { yellow: 'Первый блок', violet: 'Второй блок', orange: 'Третий блок',
    blue: 'Круги', line: 'Рамка телефона' },
}

const bakedLineColors: Partial<Record<SeriesTemplateId, Record<string, string>>> = {
  'red-ribbon': { secondaryAccent: '#A54156' },
  'acid-accent': { secondaryAccent: '#6B8F3B' },
}

const ribbonLines: Record<keyof typeof presets, string> = {
  ocean: '#147EAA', forest: '#398567', peach: '#FFB59E', lilac: '#A04D88', night: '#518433',
}

export function paletteFor(id: SeriesTemplateId, variant: PaletteVariant = 'primary'): Record<string, string> {
  if (variant !== 'primary' && variant !== 'alternative') {
    const preset: Record<string, string> = presets[variant]
    const colors = Object.fromEntries(Object.keys(paletteFor(id)).map(role => [role, preset[role]]))
    if (id === 'red-ribbon') colors.secondaryAccent = ribbonLines[variant]
    if (id === 'panorama') {
      colors.orange = preset.blue
      colors.glow = preset.accent
      colors.line = '#181B25'
    }
    if (id === 'geometry') {
      colors.yellow = preset.backgroundStart
      colors.violet = preset.backgroundEnd
      colors.orange = preset.backgroundStart
      colors.blue = preset.accent
      colors.line = '#171822'
    }
    if (id === 'soft-diagonal') {
      colors.accent = '#858798'
      colors.secondaryAccent = preset.backgroundStart
    }
    return colors
  }
  const { palettes } = layouts[id]
  const lines = variant === 'primary' ? bakedLineColors[id] : undefined
  return { ...Object.fromEntries(palettes.roles.map((role, i) => [role, palettes[variant][i]])), ...lines }
}

function translate<T extends { x: number }>(item: T, dx: number) {
  return { ...item, x: item.x + dx }
}

const modelCache = new Map<string, Model>()

export function seriesModel(id: SeriesTemplateId, count = 4): Model {
  const key = `${id}:${count}`
  const cached = modelCache.get(key)
  if (cached) return cached
  const original = buildSeriesModel(id, count)
  const model = id === 'red-ribbon' ? arrangeRibbon(original) : id === 'soft-diagonal' ? arrangeTable(original) : original
  modelCache.set(key, model)
  return model
}

function arrangeTable(model: Model): Model {
  const count = model.exports.length
  return { ...model, tags: model.tags?.slice(0, count),
    phones: model.phones.map((phone, i) => tablePhone(i, count, phone.source)) }
}

function arrangeRibbon(model: Model): Model {
  const count = model.exports.length
  const focus = ribbonFocus(count)
  // Keep the manifest array indices: saved texts and source assignments use them as keys.
  const oldFocus = count === 3 ? 1 : 2
  const order = model.exports.map((_, i) => i).filter(i => i !== oldFocus && i !== oldFocus + 1)
  order.splice(focus, 0, oldFocus)
  order.push(oldFocus + 1)
  const exports = model.exports.map((tile, i) => ({ ...tile, role: model.exports[order[i]].role }))
  function move(item: Rect) {
    const from = model.exports.findIndex(tile => item.x >= tile.x && item.x < tile.x + tile.width)
    const index = order.indexOf(from)
    return { index, dx: exports[index].x - model.exports[from].x }
  }
  const phones = model.phones.map(phone => {
    const { index, dx } = move(phone)
    const shifted = { ...translate(phone, dx), frame: index + 1 }
    if (phone.displayQuad) return { ...shifted, displayQuad: phone.displayQuad.map(([x, y]) => [x + dx, y]) }
    return { ...shifted, rotationDegrees: [0, 4, -4][index % 3] }
  })
  const extraTitles = ['Задачи\nна день', 'Месяц\nцеликом', 'Мои\nпроекты', 'Режим\nфокуса', 'Итоги\nнедели']
  const texts = model.texts.map((text, key) => {
    const { index, dx } = move(text)
    const position = text.kind === 'subtitle' ? { y: 660 } : { fontSize: 126, height: 316, width: 940 }
    return { ...translate(text, dx), frame: index + 1, value: extraTitles[key - 5] ?? text.value, ...position }
  })
  return { ...model, exports, phones, texts }
}

function buildSeriesModel(id: SeriesTemplateId, count: number): Model {
  const manifest = layouts[id]
  const model = manifest.models.find(item => item.exports.length === count)
  if (count > 4 && (id === 'gradient-collection' || id === 'acid-accent')) {
    const source = model ?? manifest.models.at(-1)!
    const angled = id === 'gradient-collection'
    // Keep slot and text indices stable. Only the last gradient slide takes the perspective pose.
    const exports = source.exports.slice(0, count).map((tile, i) => {
      const role = angled && i === count - 1 ? source.exports[3].role : source.exports[Math.min(i, 2)].role
      return { ...tile, x: i * 1080, role }
    })
    const phones = source.phones.slice(0, count - 1).map((phone, i) => {
      const shape = angled && i === count - 2 ? 2 : 0
      const base = source.phones[shape]
      const dx = exports[i + 1].x - source.exports[shape + 1].x
      return { ...translate(base, dx), source: phone.source, frame: i + 2,
        displayQuad: base.displayQuad?.map(([x, y]) => [x + dx, y]) }
    })
    const extra = ['Мой\nкалендарь', 'Все\nпроекты', 'Время\nна фокус', 'Итоги\nнедели', 'План дня', 'Месяц\nцеликом']
    const texts = source.texts.slice(0, count + 1).map((text, i) => {
      if (i < 2) return i === 0 && id === 'acid-accent' ? { ...text, height: 440 } : text
      const shape = angled && i === count ? 4 : Math.min(i, 3)
      const base = source.texts[shape]
      return { ...translate(base, exports[i - 1].x - source.exports[shape - 1].x),
        frame: i, height: 330, value: extra[i - 5] ?? text.value }
    })
    return { exports, phones, texts, omitted: [] }
  }
  if (model) return model
  const long = manifest.models.at(-1)!
  return { ...long, exports: long.exports.slice(0, count), omitted: long.omitted.filter(gap => gap.between[1] <= count),
    phones: long.phones.filter(phone => phone.x < long.exports[count - 1].x + 1080),
    texts: long.texts.filter(item => item.x < long.exports[count - 1].x + 1080) }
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
