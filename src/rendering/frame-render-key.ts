import { outputCount } from '../model'
import { paletteOverrides } from '../series-composition'
import type { RenderTarget } from './render'
import { isSeriesComposition } from '../templates/template-registry'
import { resolveSeries } from '../templates/series-layout'

const identities = new WeakMap<object, number>()
let lastIdentity = 0
function sourceIdentity(source?: object) {
  if (!source) return 0
  const known = identities.get(source)
  if (known) return known
  identities.set(source, ++lastIdentity)
  return lastIdentity
}

export function frameRenderKey({ project, frame, source, index, sources }: RenderTarget) {
  const { id, template, series, frames } = project
  const common = [id, template, index, series.appName, series.palettes?.[template.id]]
  if (sources && isSeriesComposition(template.id)) {
    const output = resolveSeries(project, template.id).frames[index]
    return JSON.stringify([...common, outputCount(project), series.v3?.palette ?? 'primary', paletteOverrides(series.v3),
      output?.texts.map(({ index }) => series.v3?.texts?.[index]),
      output?.slots.map(({ frame }) => [frame?.fit, sourceIdentity(frame && sources.get(frame.sourceId))])])
  }
  return JSON.stringify([...common, frames.length, series.gradientOverride, series.textColor, series.frameColors, frame, sourceIdentity(source)])
}
