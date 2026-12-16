import { useState } from 'react'
import { Modal } from '../cabinet/modal'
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
  const [preview, setPreview] = useState<{ src: string; number: string; alt: string }>()
  const series = isSeriesComposition(id)
  const prefix = id === 'clean' ? 'brand/home' : `templates/${id}/demo`
  return <div className={series ? 'four' : 'five'}>{outputFrames(project, emptySources).map(({ frame, index }) => {
    const number = two(index + 1)
    const src = previews[`../../assets/${prefix}-${number}.png`]
    const alt = frame.title || `Кадр ${number}`
    const picture = <img className="frame-picture" src={src} alt={alt} />
    return <figure key={frame.id}>
      {label ? <button className="plain enlarge-frame" aria-label={`Увеличить кадр ${number}`}
        onClick={() => setPreview({ src, number, alt })}>{picture}</button> : picture}
      {label && <figcaption>{number}<span> · {series ? frame.title || 'Кадр серии' : demoLabels[index]}</span></figcaption>}
    </figure>
  })}
    {preview && <Modal variant="frame-preview" title={`Кадр ${preview.number}`} close={() => setPreview(undefined)}>
      <img src={preview.src} alt={preview.alt} />
    </Modal>}
  </div>
}
