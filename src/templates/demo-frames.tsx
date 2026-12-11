import type { Project, Source } from '../model'
import { FramePicture } from '../rendering/pictures'
import { demoLabels, demoProject } from './demo'
import { outputFrames } from './output-frames'
import { isSeriesComposition } from './template-registry'
import { two } from './templates'

export function DemoFrames({ sources, project = demoProject, count = 5, label = false }: {
  sources: ReadonlyMap<string, Source>; project?: Project; count?: number; label?: boolean
}) {
  const series = isSeriesComposition(project.template.id)
  return <div className={count === 5 ? series ? 'four' : 'five' : 'three'}>{outputFrames(project, sources).slice(0, count).map(target =>
    <figure key={target.frame.id}>
      {(target.source || (series && sources.size > 0)) ? <FramePicture target={target} /> : <div className="frame-placeholder" />}
      {label && <figcaption>{two(target.index + 1)} · {series ? target.frame.title || 'Кадр серии' : demoLabels[target.index]}</figcaption>}
    </figure>
  )}</div>
}
