import { frameOrder } from '../frame-order'
import { outputCount, validCount, type Project, type Source } from '../model'
import { isSeriesComposition } from '../templates/template-registry'
import { resolveSeries } from '../templates/series-layout'

export function outputReadiness(project: Pick<Project, 'template' | 'series' | 'frames'>, sources?: ReadonlyMap<string, Source>) {
  const id = project.template.id
  if (!isSeriesComposition(id)) {
    const count = outputCount(project)
    const frames = frameOrder(project).slice(0, count)
    return {
      ready: validCount(count) && frames.length === count && frames.every(frame => Boolean(frame.sourceId) && (!sources || sources.has(frame.sourceId))),
      missing: [], layout: undefined,
    }
  }
  const layout = resolveSeries(project, id)
  const missing = layout.slots.filter(({ frame }) => !frame || (sources && !sources.has(frame.sourceId)))
  return { ready: validCount(layout.frames.length) && missing.length === 0, missing, layout }
}

export const canExport = (project: Pick<Project, 'template' | 'series' | 'frames'>, sources?: ReadonlyMap<string, Source>) =>
  outputReadiness(project, sources).ready
