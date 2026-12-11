import { validCrop } from './editor/crop'
import { sameProjectValue } from './project-equality'
import { maxFrames, minFrames } from './project-invariants'
import { supportsSchemaV1, isSeriesComposition, templateKey, type TemplateId, type SeriesTemplateId } from './templates/template-registry'

export type { TemplateId } from './templates/template-registry'
export type Format = 'png' | 'jpg'
export type Rect = { x: number; y: number; width: number; height: number }
export type Placement = { zoom: number; offsetX: number; offsetY: number }
export type MainFit = { sourceId: string; rect?: Rect; placements?: Record<string, Placement> }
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
export type Frame = {
  id: string
  sourceId: string
  title: string
  sideText?: string
  detail?: { sourceId: string; rect: Rect }
  fit?: MainFit
}
export type Series = {
  appName: string
  gradientOverride: { first: string; last: string } | null
  textColor?: string
  exportFormat: Format
  v3?: SeriesCompositionSettings
  v3ByTemplate?: Partial<Record<SeriesTemplateId, SeriesCompositionSettings>>
}
export type SeriesCompositionSettings = {
  count: number
  palette?: PaletteVariant
  colors?: Record<string, string>
  colorsByPalette?: Partial<Record<PaletteVariant, Record<string, string>>>
  slots?: Record<string, string>
  texts?: Record<string, string>
}
export type PaletteVariant = 'primary' | 'alternative'

export function paletteOverrides(settings?: SeriesCompositionSettings) {
  const variant = settings?.palette ?? 'primary'
  return { ...settings?.colorsByPalette?.[variant], ...settings?.colors }
}

export function activeSeriesComposition(settings?: SeriesCompositionSettings) {
  if (!settings) return undefined
  const { colorsByPalette: _saved, colors: _legacy, ...active } = settings
  const colors = paletteOverrides(settings)
  return { ...active, ...(Object.keys(colors).length ? { colors } : {}) }
}
export const outputCount = (project: Pick<Project, 'template' | 'series' | 'frames'>) =>
  isSeriesComposition(project.template.id) ? project.series.v3?.count ?? 4 : project.frames.length
export const canEditProject = (project: Project | undefined) => Boolean(project &&
  (isSeriesComposition(project.template.id) ? project.frames.length > 0 : validCount(project.frames.length)))
export type Project = {
  schemaVersion: 1 | 2
  id: string
  template: { id: TemplateId; version: 1 }
  series: Series
  frames: Frame[]
}
export type Source = {
  id: string
  draftId: string
  blob: Blob
  name: string
  mime: 'image/png' | 'image/jpeg'
  byteLength: number
  sha256?: string
  rawWidth: number
  rawHeight: number
  width: number
  height: number
}
export type Snapshot = { project: Project; past: Project[]; future: Project[] }
export { minFrames, maxFrames, maxFrameTextLength } from './project-invariants'
export const validCount = (count: number) => count >= minFrames && count <= maxFrames

export function frameComposition(frame: Frame, id: TemplateId) {
  return {
    sourceId: frame.sourceId, title: frame.title,
    sideText: id === 'offset' ? frame.sideText || undefined : undefined,
    detail: id === 'detail' ? frame.detail : undefined,
    crop: frame.fit?.rect, placement: frame.fit?.placements?.[templateKey(id)],
  }
}

export function thumbnailComposition(project: Pick<Project, 'template' | 'series' | 'frames'>) {
  const { appName, gradientOverride, textColor } = project.series
  const frame = project.frames[0]
  if (frame && isSeriesComposition(project.template.id)) {
    return { template: project.template, appName, gradientOverride, textColor, v3: activeSeriesComposition(project.series.v3),
      frames: project.frames.map(item => ({ id: item.id, ...frameComposition(item, project.template.id) })) }
  }
  return frame && { template: project.template, appName, gradientOverride, textColor, total: project.frames.length,
    frame: frameComposition(frame, project.template.id) }
}

export function newProject(id: TemplateId): Project {
  return {
    schemaVersion: supportsSchemaV1(id) ? 1 : 2, id: crypto.randomUUID(), template: { id, version: 1 },
    series: { appName: '', gradientOverride: null, exportFormat: 'png' }, frames: [],
  }
}

export type Command =
  | { type: 'add'; sources: Source[]; slots?: Record<string, string> }
  | { type: 'remove'; id: string }
  | { type: 'move'; id: string; to: number }
  | { type: 'replace'; id: string; source: Source }
  | { type: 'replaceFit'; id: string; source: Source; template: TemplateId;
      value: { rect: Rect; placement: Placement } | null }
  | { type: 'text'; id: string; field: 'title' | 'sideText'; value: string }
  | { type: 'v3Text'; zone: number; value: string }
  | { type: 'v3Palette'; value: PaletteVariant }
  | { type: 'v3Color'; role: string; value: string | null }
  | { type: 'crop'; id: string; source: Pick<Source, 'id' | 'width' | 'height'>; rect: Rect | null }
  | { type: 'appName'; value: string }
  | { type: 'gradient'; value: Series['gradientOverride'] }
  | { type: 'template'; id: TemplateId; base: Project }
  | { type: 'fit'; id: string; source: Pick<Source, 'id' | 'width' | 'height'>; template: TemplateId;
      value: { rect: Rect; placement: Placement } | null }
  | { type: 'textColor'; value: string | null }
  | { type: 'v3'; value: SeriesCompositionSettings }
  | { type: 'format'; value: Format }

function withoutSlotReference(settings: SeriesCompositionSettings, frameId: string): SeriesCompositionSettings {
  if (!Object.values(settings.slots ?? {}).includes(frameId)) return settings
  return { ...settings, slots: Object.fromEntries(Object.entries(settings.slots!).filter(([, id]) => id !== frameId)) }
}

export function apply(project: Project, command: Command): Project {
  if (command.type === 'v3Palette' || command.type === 'v3Color') {
    if (!isSeriesComposition(project.template.id)) return project
    const { colors: _legacy, ...settings } = project.series.v3 ?? { count: 4 }
    const current = settings.palette ?? 'primary'
    const colors = paletteOverrides(project.series.v3)
    if (command.type === 'v3Color') {
      if ((colors[command.role] ?? null) === command.value) return project
      if (command.value === null) delete colors[command.role]
      else colors[command.role] = command.value
    } else if (command.value === current) return project
    const colorsByPalette = { ...settings.colorsByPalette }
    if (Object.keys(colors).length) colorsByPalette[current] = colors
    else delete colorsByPalette[current]
    return apply(project, { type: 'v3', value: {
      ...settings, palette: command.type === 'v3Palette' ? command.value : current, colorsByPalette,
    } })
  }
  if (command.type === 'v3Text') {
    if (!isSeriesComposition(project.template.id)) return project
    const settings = project.series.v3 ?? { count: 4 }
    if ((settings.texts?.[command.zone] ?? '') === command.value) return project
    return apply(project, { type: 'v3', value: {
      ...settings, texts: { ...settings.texts, [command.zone]: command.value },
    } })
  }
  if (command.type === 'template') {
    if (command.base !== project || command.id === project.template.id) return project
    const { v3, v3ByTemplate, ...rest } = project.series
    const saved = { ...v3ByTemplate }
    if (v3 && isSeriesComposition(project.template.id)) saved[project.template.id] = v3
    const next = isSeriesComposition(command.id) ? saved[command.id] : undefined
    if (isSeriesComposition(command.id)) delete saved[command.id]
    const series = { ...rest, ...(next && { v3: next }),
      ...(Object.keys(saved).length > 0 && { v3ByTemplate: saved }) }
    return { ...project, series, schemaVersion: 2, template: { id: command.id, version: 1 } }
  }
  if (command.type === 'v3') {
    if (!isSeriesComposition(project.template.id) || sameProjectValue(project.series.v3, command.value)) return project
    return { ...project, series: { ...project.series, v3: command.value } }
  }
  if (command.type === 'textColor') {
    if ((project.series.textColor ?? null) === command.value) return project
    const series = { ...project.series }
    if (command.value === null) delete series.textColor
    else series.textColor = command.value
    return { ...project, series }
  }
  if (command.type === 'add') {
    if (!command.sources.length) return project
    if (project.frames.length + command.sources.length > maxFrames) throw Error('SeriesFull')
    return {
      ...project,
      ...(command.slots && isSeriesComposition(project.template.id) && { series: { ...project.series,
        v3: { count: 4, ...project.series.v3, slots: command.slots } } }),
      frames: [...project.frames, ...command.sources.map(source => ({
        id: source.id, sourceId: source.id, title: '',
      }))],
    }
  }
  if (command.type === 'appName' || command.type === 'format' || command.type === 'gradient') {
    const key = command.type === 'appName' ? 'appName'
      : command.type === 'format' ? 'exportFormat' : 'gradientOverride'
    if (sameProjectValue(project.series[key], command.value)) return project
    return { ...project, series: { ...project.series, [key]: command.value } }
  }
  const index = project.frames.findIndex(frame => frame.id === command.id)
  if (index < 0) throw Error('UnknownFrame')
  const frames = [...project.frames]
  const frame = frames[index]
  switch (command.type) {
    case 'remove': {
      frames.splice(index, 1)
      const { v3, v3ByTemplate } = project.series
      const series = { ...project.series,
        ...(v3 && { v3: withoutSlotReference(v3, frame.id) }),
        ...(v3ByTemplate && { v3ByTemplate: Object.fromEntries(Object.entries(v3ByTemplate).map(([id, settings]) =>
          [id, withoutSlotReference(settings, frame.id)])) }),
      }
      return { ...project, frames, series }
    }
    case 'move':
      if (command.to === index || command.to < 0 || command.to >= frames.length) return project
      frames.splice(index, 1)
      frames.splice(command.to, 0, frame)
      break
    case 'replace':
      frames[index] = { ...frame, sourceId: command.source.id, detail: undefined, fit: undefined }
      break
    case 'replaceFit': {
      if (command.template !== project.template.id) return project
      const { value, source } = command
      if (value && (!validFitRect(value.rect, source) || !validPlacement(value.placement))) return project
      const cropped = value && !sameProjectValue(value.rect, fullRect)
      const placed = value && !sameProjectValue(value.placement, defaultPlacement)
      frames[index] = { ...frame, sourceId: source.id, detail: undefined,
        fit: cropped || placed ? { sourceId: source.id,
          ...(cropped ? { rect: value.rect } : {}),
          ...(placed ? { placements: { [templateKey(command.template)]: value.placement } } : {}) } : undefined }
      break
    }
    case 'fit': {
      if (frame.sourceId !== command.source.id || command.template !== project.template.id) return project
      let fit: MainFit | undefined
      if (command.value) {
        const { rect, placement } = command.value
        if (!validFitRect(rect, command.source) || !validPlacement(placement)) return project
        const placements = { ...frame.fit?.placements }
        const key = templateKey(command.template)
        if (placement.zoom === 1 && placement.offsetX === 0 && placement.offsetY === 0) delete placements[key]
        else placements[key] = placement
        const cropped = rect.x !== 0 || rect.y !== 0 || rect.width !== 1 || rect.height !== 1
        if (cropped || Object.keys(placements).length) {
          fit = { sourceId: frame.sourceId, ...(cropped ? { rect } : {}),
            ...(Object.keys(placements).length ? { placements } : {}) }
        }
      }
      if (sameProjectValue(frame.fit, fit)) return project
      frames[index] = { ...frame, fit }
      return { ...project, schemaVersion: 2, frames }
    }
    case 'text':
      if ((frame[command.field] ?? '') === command.value) return project
      frames[index] = { ...frame, [command.field]: command.value }
      break
    case 'crop': {
      const { source, rect } = command
      if (project.template.id !== 'detail' || source.id !== frame.sourceId) return project
      if (rect && !validCrop(rect, source)) throw Error('InvalidCrop')
      if (sameProjectValue(frame.detail?.rect ?? null, rect)) return project
      frames[index] = { ...frame, detail: rect ? { sourceId: source.id, rect } : undefined }
      break
    }
  }
  return { ...project, frames }
}

export function references(projects: Project[]): Set<string> {
  return new Set(projects.flatMap(project => project.frames.map(frame => frame.sourceId)))
}

export function trimHistory(snapshot: Snapshot, sources: ReadonlyMap<string, Source>): Snapshot {
  const { project } = snapshot
  const past = [...snapshot.past]
  const future = [...snapshot.future]
  const live = references([project])
  const historyBytes = () => [...references([...past, ...future])].reduce(
    (total, id) => total + (live.has(id) ? 0 : sources.get(id)?.byteLength ?? 0), 0,
  )
  while (past.length + future.length > 20 || historyBytes() > 40_000_000) {
    if (past.length >= future.length) past.shift()
    else future.shift()
  }
  return { project, past, future }
}

export function compactSnapshot(snapshot: Snapshot, sources: ReadonlyMap<string, Source>) {
  const next = trimHistory(snapshot, sources)
  const live = references([next.project, ...next.past, ...next.future])
  return { snapshot: next, sources: new Map([...sources].filter(([id]) => live.has(id))) }
}

export function recordEdit(before: Snapshot, project: Project): Snapshot {
  return { project, past: [...before.past, before.project], future: [] }
}

export function sourcesAfterCommand(sources: ReadonlyMap<string, Source>, command: Command) {
  const next = new Map(sources)
  if (command.type === 'add') for (const source of command.sources) next.set(source.id, source)
  if (command.type === 'replace' || command.type === 'replaceFit') next.set(command.source.id, command.source)
  return next
}

export function undoRedo(snapshot: Snapshot, direction: 'past' | 'future'): Snapshot {
  const next = snapshot[direction].at(-1)
  if (!next) return snapshot
  const opposite = direction === 'past' ? 'future' : 'past'
  return {
    ...snapshot,
    project: { ...next, schemaVersion: snapshot.project.schemaVersion, series: { ...next.series, exportFormat: snapshot.project.series.exportFormat } },
    [direction]: snapshot[direction].slice(0, -1),
    [opposite]: [...snapshot[opposite], snapshot.project],
  }
}
