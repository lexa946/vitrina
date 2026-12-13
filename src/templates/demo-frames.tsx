import type { Project } from '../model'
import { emptySources } from '../rendering/pictures'
import { demoLabels, demoProject } from './demo'
import { outputFrames } from './output-frames'
import { isSeriesComposition } from './template-registry'
import { two } from './templates'

const previews = import.meta.glob<string>(['../../assets/brand/home-*.png', '../../assets/templates/*/demo-*.png'],
  { eager: true, import: 'default' })

export function DemoFrames({ project = demoProject, label = false }: { project?: Project; label?: boolean }) {
  const { id } = project.template
  const series = isSeriesComposition(id)
  const prefix = id === 'clean' ? 'brand/home' : `templates/${id}/demo`
  return <div className={series ? 'four' : 'five'}>{outputFrames(project, emptySources).map(({ frame, index }) => {
    const number = two(index + 1)
    return <figure key={frame.id}>
      <img className="frame-picture" src={previews[`../../assets/${prefix}-${number}.png`]} alt={frame.title || `Кадр ${number}`} />
      {label && <figcaption>{number} · {series ? frame.title || 'Кадр серии' : demoLabels[index]}</figcaption>}
    </figure>
  })}</div>
}
