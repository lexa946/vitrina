import { colorRoles, presetNames } from './templates/presets'
import { validCrop } from './editor/crop'
import type { Project, Source } from './project-types'
import { validFitRect, validPlacement } from './project-geometry'
import { references } from './project-history'
import {
  maxFrames, validCount, maxAppNameLength, maxFrameTextLength, validText,
  uniqueFrameIds, validAssignments, validHexColor, validPlacementKeys,
} from './project-invariants'
import { supportsSchemaV1, isSeriesComposition, templateIds } from './templates/template-registry'

function record(value: unknown) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validColors(colors: Record<string, string>) {
  return record(colors) && Object.entries(colors).every(([role, color]) =>
    colorRoles.some(key => role === key) && role !== 'index' && role !== 'sideText' && validHexColor(color))
}

export function validateProject(project: Project, id: string) {
  const error = projectError(project, id)
  if (error) throw Error(error)
}

export function projectError(project: Project, id: string) {
  if ((project?.schemaVersion !== 1 && project?.schemaVersion !== 2) || project.template?.version !== 1 ||
    !templateIds.includes(project.template.id) ||
    (project.schemaVersion === 1 && !supportsSchemaV1(project.template.id))) return 'UnsupportedVersion'
  const blanks = project.series?.emptyFrames
  if (blanks !== undefined && (!record(blanks) || !Array.isArray(project.frames) ||
    Object.keys(blanks).length + project.frames.length > maxFrames ||
    Object.entries(blanks).some(([key, text]) => !/^[0-9]$/.test(key) || !record(text) ||
      Object.keys(text).some(field => field !== 'title' && field !== 'sideText') ||
      !validText(text.title, maxFrameTextLength) ||
      (text.sideText !== undefined && !validText(text.sideText, maxFrameTextLength))))) return 'BrokenReferences'
  const gradient = project.series?.gradientOverride
  const settings = project.series?.v3
  const saved = project.series?.v3ByTemplate
  if ((settings !== undefined && !record(settings)) || (saved !== undefined && !record(saved)) ||
    (project.series?.palettes !== undefined && !record(project.series.palettes))) return 'BrokenReferences'
  for (const [template, state] of Object.entries(project.series?.palettes ?? {})) {
    if (!templateIds.some(id => id === template) || !record(state) ||
      Object.keys(state).some(key => key !== 'selected' && key !== 'custom' &&
        !(template === 'frameless' && (key === 'dotGap' || key === 'decorOpacity'))) ||
      (state.dotGap !== undefined && (!Number.isInteger(state.dotGap) || state.dotGap < 0 || state.dotGap > 40)) ||
      (state.decorOpacity !== undefined && (!Number.isInteger(state.decorOpacity) || state.decorOpacity < 0 || state.decorOpacity > 100)) ||
      typeof state.selected !== 'string' ||
      (state.selected === 'custom' ? !state.custom : !Object.hasOwn(presetNames, state.selected)) ||
      (state.selected === 'alternative' && !isSeriesComposition(template)) ||
      (state.custom !== undefined && (!record(state.custom) || !state.custom.backgroundStart || !state.custom.backgroundEnd || !state.custom.heading ||
        Object.entries(state.custom).some(([role, color]) => !colorRoles.some(key => role === key) ||
          typeof color !== 'string' || !validHexColor(color))))) return 'BrokenReferences'
  }
  if (project.id !== id || !Array.isArray(project.frames) ||
    project.frames.length > maxFrames || !uniqueFrameIds(project.frames) ||
    (project.series?.frameCount !== undefined && !validCount(project.series.frameCount)) ||
    !validText(project.series?.appName, maxAppNameLength) || !['png', 'jpg'].includes(project.series.exportFormat) ||
    (gradient !== null && (!gradient || !validHexColor(gradient.first) || !validHexColor(gradient.last))) ||
    (project.series.textColor !== undefined && !validHexColor(project.series.textColor)) ||
    Object.entries(project.series.frameColors ?? {}).some(([role, color]) =>
      !['appLabel', 'index', 'sideText', 'line'].includes(role) || typeof color !== 'string' || !validHexColor(color)) ||
    project.frames.some(frame => !frame.id || !frame.sourceId || !validText(frame.title, maxFrameTextLength) ||
      (frame.sideText !== undefined && !validText(frame.sideText, maxFrameTextLength)) ||
      (frame.fit && (project.schemaVersion !== 2 || frame.fit.sourceId !== frame.sourceId ||
        (!validPlacementKeys(frame.fit.placements) || Object.values(frame.fit.placements ?? {}).some(p => !validPlacement(p))))))) {
    return 'BrokenReferences'
  }
  if ((settings && !isSeriesComposition(project.template.id)) ||
    (saved && Object.keys(saved).some(key => !isSeriesComposition(key) || key === project.template.id))) return 'BrokenReferences'
  for (const layout of [...(settings ? [settings] : []), ...Object.values(saved ?? {})]) {
    if (!record(layout) || Object.keys(layout).some(key => !['count', 'palette', 'colors', 'colorsByPalette', 'slots', 'texts'].includes(key))) return 'BrokenReferences'
    if (project.schemaVersion !== 2 || !validCount(layout.count) ||
      (layout.palette !== undefined && (typeof layout.palette !== 'string' || !Object.hasOwn(presetNames, layout.palette))) ||
      (layout.colors !== undefined && !validColors(layout.colors)) ||
      (layout.colorsByPalette !== undefined && (!record(layout.colorsByPalette) ||
        Object.entries(layout.colorsByPalette).some(([variant, colors]) =>
          !Object.hasOwn(presetNames, variant) || !validColors(colors)))) ||
      (layout.slots !== undefined && (!record(layout.slots) || Object.keys(layout.slots).some(key => !/^[0-9]$/.test(key)))) ||
      !validAssignments(layout.slots, project.frames) ||
      (layout.texts !== undefined && (!record(layout.texts) || Object.entries(layout.texts).some(([zone, value]) =>
        !/^(?:[0-9]|1[0-9])$/.test(zone) || !validText(value, maxFrameTextLength))))) return 'BrokenReferences'
  }
}

export function hasProjectSources(projects: Project[], sources: ReadonlyMap<string, Source>): boolean {
  return [...references(projects)].every(id => {
    const source = sources.get(id)
    return source?.blob instanceof Blob && source.blob.size === source.byteLength &&
      source.width > 0 && source.height > 0
  }) && projects.every(({ frames }) => frames.every(frame =>
    (!frame.detail || (frame.detail.sourceId === frame.sourceId && validCrop(frame.detail.rect, sources.get(frame.sourceId)!))) &&
    (!frame.fit?.rect || validFitRect(frame.fit.rect, sources.get(frame.sourceId)!))))
}
