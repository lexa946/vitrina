import type { Project, Source } from '../model'
import type { RenderTarget } from '../rendering/render'
import { isSeriesComposition } from './template-registry'
import { resolveSeries, type SourceSlot } from './series-layout'
export { canExport } from '../export/series-readiness'

export function outputPlan(project: Project, sources: ReadonlyMap<string, Source>) {
  const id = project.template.id
  if (!isSeriesComposition(id)) return {
    targets: project.frames.map((frame, index) => ({ project, frame, source: sources.get(frame.sourceId), index })) as RenderTarget[],
    missing: [] as SourceSlot[], layout: undefined,
  }
  const layout = resolveSeries(project, id)
  return {
    targets: layout.frames.map(({ id, tile }, index) => ({
      project, index, frame: { id, sourceId: '', title: tile.role ?? '' }, sources,
    })) as RenderTarget[],
    missing: layout.slots.filter(({ frame }) => !frame || !sources.has(frame.sourceId)), layout,
  }
}

export const outputFrames = (project: Project, sources: ReadonlyMap<string, Source>) => outputPlan(project, sources).targets
export const missingScreens = (project: Project, sources: ReadonlyMap<string, Source>) => outputPlan(project, sources).missing

