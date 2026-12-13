import { colorRoles, presetNames } from './templates/presets'
import { validCrop } from './editor/crop'
import { maxFrames, minFrames, type Project, type Source } from './model'
import { validFitRect, validPlacement } from './project-geometry'
import { references } from './project-history'
import { uniqueFrameIds, validAssignments, validHexColor, validPlacementKeys } from './project-invariants'
import { supportsSchemaV1, isSeriesComposition, templateIds } from './templates/template-registry'

export function validateProject(project: Project, id: string) {
  if ((project?.schemaVersion !== 1 && project?.schemaVersion !== 2) || project.template?.version !== 1 ||
    !templateIds.includes(project.template.id) ||
    (project.schemaVersion === 1 && !supportsSchemaV1(project.template.id))) throw Error('UnsupportedVersion')
  const gradient = project.series?.gradientOverride
  const settings = project.series?.v3
  const saved = project.series?.v3ByTemplate
  for (const [template, state] of Object.entries(project.series?.palettes ?? {})) {
    if (!templateIds.some(id => id === template) || !state ||
      (state.selected === 'custom' ? !state.custom : !Object.hasOwn(presetNames, state.selected)) ||
      (state.selected === 'alternative' && !isSeriesComposition(template)) ||
      (state.custom && (!state.custom.backgroundStart || !state.custom.backgroundEnd || !state.custom.heading ||
        Object.entries(state.custom).some(([role, color]) => !colorRoles.some(key => role === key) ||
          typeof color !== 'string' || !validHexColor(color))))) throw Error('BrokenReferences')
  }
  if (project.id !== id || !Array.isArray(project.frames) ||
    project.frames.length > maxFrames || !uniqueFrameIds(project.frames) ||
    typeof project.series?.appName !== 'string' || !['png', 'jpg'].includes(project.series.exportFormat) ||
    (gradient !== null && (!gradient || !validHexColor(gradient.first) || !validHexColor(gradient.last))) ||
    (project.series.textColor !== undefined && !validHexColor(project.series.textColor)) ||
    Object.entries(project.series.frameColors ?? {}).some(([role, color]) =>
      !['appLabel', 'index', 'sideText', 'line'].includes(role) || typeof color !== 'string' || !validHexColor(color)) ||
    project.frames.some(frame => !frame.id || !frame.sourceId || typeof frame.title !== 'string' ||
      (frame.sideText !== undefined && typeof frame.sideText !== 'string') ||
      (frame.fit && (project.schemaVersion !== 2 || frame.fit.sourceId !== frame.sourceId ||
        (!validPlacementKeys(frame.fit.placements) || Object.values(frame.fit.placements ?? {}).some(p => !validPlacement(p))))))) {
    throw Error('BrokenReferences')
  }
  if ((settings && !isSeriesComposition(project.template.id)) ||
    (saved && Object.keys(saved).some(key => !isSeriesComposition(key) || key === project.template.id))) throw Error('BrokenReferences')
  for (const layout of [...(settings ? [settings] : []), ...Object.values(saved ?? {})]) {
    if (!layout) throw Error('BrokenReferences')
    if (project.schemaVersion !== 2 || !Number.isInteger(layout.count) ||
      layout.count < minFrames || layout.count > maxFrames ||
      (layout.palette !== undefined && !Object.hasOwn(presetNames, layout.palette)) ||
      Object.values(layout.colors ?? {}).some(color => typeof color !== 'string' || !validHexColor(color)) ||
      Object.entries(layout.colorsByPalette ?? {}).some(([variant, colors]) =>
        !Object.hasOwn(presetNames, variant) || !colors || typeof colors !== 'object' ||
        Object.values(colors).some(color => typeof color !== 'string' || !validHexColor(color))) ||
      Object.keys(layout.slots ?? {}).some(key => !/^[0-9]$/.test(key)) ||
      !validAssignments(layout.slots, project.frames) ||
      Object.values(layout.texts ?? {}).some(value => typeof value !== 'string' || value.length > 8000)) throw Error('BrokenReferences')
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
