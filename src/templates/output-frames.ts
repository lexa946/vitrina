import type { Project, Source } from '../model'
import type { RenderTarget } from '../rendering/render'
import { outputReadiness } from '../export/series-readiness'
import type { SourceSlot } from './series-layout'
export { canExport } from '../export/series-readiness'

export type OutputPlan = {
  targets: RenderTarget[]
  missing: SourceSlot[]
  layout?: NonNullable<ReturnType<typeof outputReadiness>['layout']>
  ready: boolean
}

export function outputPlan(project: Project, sources: ReadonlyMap<string, Source>): OutputPlan {
  const { ready, missing, layout } = outputReadiness(project, sources)
  if (!layout) return {
    targets: project.frames.map((frame, index) => ({ project, frame, source: sources.get(frame.sourceId), index })),
    missing, ready,
  }
  return {
    targets: layout.frames.map(({ id, tile }, index) => ({
      project, index, frame: { id, sourceId: '', title: tile.role ?? '' }, sources,
    })),
    missing, layout, ready,
  }
}

export const outputFrames = (project: Project, sources: ReadonlyMap<string, Source>) => outputPlan(project, sources).targets
export const missingScreens = (project: Project, sources: ReadonlyMap<string, Source>) => outputPlan(project, sources).missing

