import { frameOrder } from '../frame-order'
import { outputCount, type Project, type Source } from '../model'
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

const plans = new WeakMap<Project, WeakMap<ReadonlyMap<string, Source>, OutputPlan>>()

export function outputPlan(project: Project, sources: ReadonlyMap<string, Source>): OutputPlan {
  const cached = plans.get(project)?.get(sources)
  if (cached) return cached
  const { ready, missing, layout } = outputReadiness(project, sources)
  const plan: OutputPlan = !layout ? {
    targets: frameOrder(project).slice(0, outputCount(project)).map((frame, index) => ({ project, frame, source: sources.get(frame.sourceId), index })),
    missing, ready,
  } : {
    targets: layout.frames.map(({ id, tile }, index) => ({
      project, index, frame: { id, sourceId: '', title: tile.role ?? '' }, sources,
    })),
    missing, layout, ready,
  }
  let bySources = plans.get(project)
  if (!bySources) { bySources = new WeakMap(); plans.set(project, bySources) }
  bySources.set(sources, plan)
  return plan
}

export const outputFrames = (project: Project, sources: ReadonlyMap<string, Source>) => outputPlan(project, sources).targets
export const missingScreens = (project: Project, sources: ReadonlyMap<string, Source>) => outputPlan(project, sources).missing

