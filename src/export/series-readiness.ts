import { validCount, type Project, type Source } from '../model'
import { isV3Template } from '../templates/template-registry'
import { resolveV3 } from '../templates/v3-layout'

export function canExport(project: Pick<Project, 'template' | 'series' | 'frames'>, sources?: ReadonlyMap<string, Source>) {
  const id = project.template.id
  if (!isV3Template(id)) return validCount(project.frames.length) && (!sources || project.frames.every(frame => sources.has(frame.sourceId)))
  const { frames, slots } = resolveV3(project, id)
  return validCount(frames.length) && slots.every(({ frame }) => frame && (!sources || sources.has(frame.sourceId)))
}
