import { addFrames, assignFrame, frameOrder } from './frame-order'
import { transferTemplateText } from './templates/transfer-text'
import { validCrop } from './editor/crop'
import { sameProjectValue } from './project-equality'
import { projectError } from './project-validation'
import { maxFrames, minFrames, validCount } from './project-invariants'
import { defaultPlacement, fullRect, validFitRect, validPlacement } from './project-geometry'
import { withoutSlotReference } from './series-composition'
import { supportsSchemaV1, isSeriesComposition, templateKey, type TemplateId } from './templates/template-registry'
import type { MainFit, Project } from './project-types'
import type { Command } from './project-command'

export type { TemplateId } from './templates/template-registry'
export type { Format, Rect, Placement, MainFit, Frame, Series, SeriesCompositionSettings, PaletteVariant, Project, Source, Snapshot } from './project-types'
export type { Command } from './project-command'
export { references, trimHistory, compactSnapshot, recordEdit, sourcesAfterCommand, undoRedo } from './project-history'
export { activeSeriesComposition, paletteOverrides } from './series-composition'
export { outputCount, canEditProject, frameComposition, thumbnailComposition } from './project-query'
export { fullRect, defaultPlacement, validPlacement, containsRect, validFitRect } from './project-geometry'
export { minFrames, maxFrames, maxFrameTextLength, validCount } from './project-invariants'

export function newProject(id: TemplateId): Project {
  return {
    schemaVersion: supportsSchemaV1(id) ? 1 : 2, id: crypto.randomUUID(), template: { id, version: 1 },
    series: { appName: '', gradientOverride: null, exportFormat: 'png' }, frames: [],
  }
}

export function apply(project: Project, command: Command): Project {
  const next = applyCommand(project, command)
  return next === project || projectError(next, project.id) ? project : next
}

function applyCommand(project: Project, command: Command): Project {
  if (command.type === 'frameCount') {
    if (!validCount(command.value)) return project
    if (isSeriesComposition(project.template.id)) {
      return applyCommand(project, { type: 'v3', value: { ...project.series.v3, count: command.value } })
    }
    if (command.value === (project.series.frameCount ?? project.frames.length)) return project
    return { ...project, series: { ...project.series, frameCount: command.value } }
  }
  if (command.type === 'palette') {
    if (!command.value) return project
    const { id } = project.template
    const { palettes } = project.series
    if (sameProjectValue(palettes?.[id], command.value)) return project
    return { ...project, series: { ...project.series, palettes: { ...palettes, [id]: command.value } } }
  }
  if (command.type === 'v3Text') {
    if (!isSeriesComposition(project.template.id) || !Number.isInteger(command.zone)) return project
    const settings = project.series.v3 ?? { count: 4 }
    if ((settings.texts?.[command.zone] ?? '') === command.value) return project
    return applyCommand(project, { type: 'v3', value: {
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
    const needsFrames = !isSeriesComposition(command.id) && !rest.frameCount && project.frames.length < minFrames
    const series = { ...rest, ...(needsFrames && { frameCount: minFrames }), ...(next && { v3: next }),
      ...(Object.keys(saved).length > 0 && { v3ByTemplate: saved }) }
    return transferTemplateText(project, { ...project, series, schemaVersion: 2, template: { id: command.id, version: 1 } })
  }
  if (command.type === 'v3') {
    if (!command.value) return project
    if (!isSeriesComposition(project.template.id) || sameProjectValue(project.series.v3, command.value)) return project
    return { ...project, series: { ...project.series, v3: command.value } }
  }
  if (command.type === 'add') {
    if (!command.sources.length) return project
    if (project.frames.length + command.sources.length > maxFrames) throw Error('SeriesFull')
    const next = addFrames(project, command.sources.map(source => ({
      id: source.id, sourceId: source.id, title: '',
    })))
    if (command.slots && isSeriesComposition(project.template.id)) {
      next.series = { ...next.series, v3: { count: 4, ...next.series.v3, slots: command.slots } }
    }
    return next
  }
  if (command.type === 'appName' || command.type === 'format') {
    const key = command.type === 'appName' ? 'appName' : 'exportFormat'
    if (sameProjectValue(project.series[key], command.value)) return project
    return { ...project, series: { ...project.series, [key]: command.value } }
  }
  if (command.type === 'assignFrame') {
    if (isSeriesComposition(project.template.id) || command.to >= (project.series.frameCount ?? project.frames.length)) return project
    return assignFrame(project, command.id, command.to)
  }
  if (command.type === 'text' && command.id.startsWith('empty-')) {
    if (isSeriesComposition(project.template.id) || !['title', 'sideText'].includes(command.field)) return project
    const order = frameOrder(project)
    const position = order.findIndex(frame => frame.id === command.id && !frame.sourceId)
    if (position < 0 || (order[position][command.field] ?? '') === command.value) return project
    const blanks = project.series.emptyFrames
    const text = { title: '', ...blanks?.[position], [command.field]: command.value }
    return { ...project, series: { ...project.series, emptyFrames: { ...blanks, [position]: text } } }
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
      if (!Number.isInteger(command.to) || command.to === index || command.to < 0 || command.to >= frames.length) return project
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
      return { ...project, schemaVersion: 2, frames }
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
      if (command.field !== 'title' && command.field !== 'sideText') return project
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
    default: return project
  }
  return { ...project, frames }
}

