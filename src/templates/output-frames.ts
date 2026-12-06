import type { Project, Source } from '../model'
import type { RenderTarget } from '../rendering/render'
import { isV3Template } from './template-registry'
import { resolveV3 } from './v3-layout'
export { canExport } from '../export/series-readiness'

export function outputFrames(project: Project, sources: ReadonlyMap<string, Source>): RenderTarget[] {
  const id = project.template.id
  if (!isV3Template(id)) return project.frames.map((frame, index) => ({ project, frame, source: sources.get(frame.sourceId), index }))
  return resolveV3(project, id).frames.map(({ id, tile }, index) => ({
    project, index, frame: { id, sourceId: '', title: tile.role ?? '' }, v3Sources: sources,
  }))
}

export function missingScreens(project: Project, sources: ReadonlyMap<string, Source>) {
  const id = project.template.id
  return isV3Template(id) ? resolveV3(project, id).slots.filter(({ frame }) => !frame || !sources.has(frame.sourceId)) : []
}

