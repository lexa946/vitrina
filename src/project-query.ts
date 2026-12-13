import { frameOrder } from './frame-order'
import type { Frame, Project } from './project-types'
import { validCount } from './project-invariants'
import { activeSeriesComposition } from './series-composition'
import { isSeriesComposition, templateKey, type TemplateId } from './templates/template-registry'

export const outputCount = (project: Pick<Project, 'template' | 'series' | 'frames'>) =>
  isSeriesComposition(project.template.id) ? project.series.v3?.count ?? 4 : project.series.frameCount ?? project.frames.length

export const canEditProject = (project: Project | undefined) => Boolean(project &&
  (isSeriesComposition(project.template.id) ? project.frames.length > 0 : validCount(project.frames.length)))

export function frameComposition(frame: Frame, id: TemplateId) {
  return {
    sourceId: frame.sourceId, title: frame.title,
    sideText: id === 'offset' ? frame.sideText || undefined : undefined,
    detail: id === 'detail' ? frame.detail : undefined,
    crop: frame.fit?.rect, placement: frame.fit?.placements?.[templateKey(id)],
  }
}

export function thumbnailComposition(project: Pick<Project, 'template' | 'series' | 'frames'>) {
  const { appName, gradientOverride, textColor } = project.series
  const frame = isSeriesComposition(project.template.id) ? project.frames[0] : frameOrder(project)[0]
  const palette = project.series.palettes?.[project.template.id]
  if (frame && isSeriesComposition(project.template.id)) {
    return { template: project.template, appName, gradientOverride, textColor, palette, v3: activeSeriesComposition(project.series.v3),
      frames: project.frames.map(item => ({ id: item.id, ...frameComposition(item, project.template.id) })) }
  }
  return frame && { template: project.template, appName, gradientOverride, textColor, palette, frameColors: project.series.frameColors, total: outputCount(project),
    frame: frameComposition(frame, project.template.id) }
}
