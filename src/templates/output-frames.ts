import type { Project, Source } from '../model'
import type { RenderTarget } from '../rendering/render'
import { isSeriesComposition } from './template-registry'
import { resolveSeries } from './series-layout'
export { canExport } from '../export/series-readiness'

export function outputFrames(project: Project, sources: ReadonlyMap<string, Source>): RenderTarget[] {
  const id = project.template.id
  if (!isSeriesComposition(id)) return project.frames.map((frame, index) => ({ project, frame, source: sources.get(frame.sourceId), index }))
  return resolveSeries(project, id).frames.map(({ id, tile }, index) => ({
    project, index, frame: { id, sourceId: '', title: tile.role ?? '' }, sources: sources,
  }))
}

export function missingScreens(project: Project, sources: ReadonlyMap<string, Source>) {
  const id = project.template.id
  return isSeriesComposition(id) ? resolveSeries(project, id).slots.filter(({ frame }) => !frame || !sources.has(frame.sourceId)) : []
}

