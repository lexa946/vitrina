import type { ReactNode } from 'react'
import { outputCount, type Project, type Source, type TemplateId } from '../model'
import { DemoFrames } from '../templates/demo-frames'
import { TrialAssignments, TrialFrames, useTemplateTry } from '../templates/template-try'
import { templateFor } from '../templates/templates'
import { templateDefinitions } from '../templates/template-registry'

export function TemplateDetail({ id, trialProject, trial, demoProject, demoSources, error,
  disabled, start, back }: {
  id: TemplateId
  trialProject?: Project
  trial: ReturnType<typeof useTemplateTry>
  demoProject: Project
  demoSources: ReadonlyMap<string, Source>
  error?: ReactNode
  disabled: boolean
  start: () => void
  back: () => void
}) {
  const template = templateFor(id)
  return <main className="shell public-page">
    <button className="plain back" onClick={back}>← Все шаблоны</button>
    <div className="page-heading"><div><h1>{template.name}</h1><p className="lede">{templateDefinitions[id].description}</p></div>
      <button className="primary" disabled={disabled} onClick={start}>Использовать шаблон</button>
    </div>
    <section className="demo-board template-board">
      <div className="board-heading"><strong>{trialProject ? 'Ваша примерка' : 'Пример серии · Пункт'}</strong>
        <small>{outputCount(trialProject ?? demoProject)} КАДРОВ</small></div>
      <div className="stage">{trialProject ? <TrialFrames project={trialProject} files={trial.files} />
        : <DemoFrames project={demoProject} sources={demoSources} label />}</div>
      {trialProject && <TrialAssignments project={trialProject} trial={trial} />}
      {error}
    </section>
    <p className="caption">Вертикальная серия　 1080 × 1920 px　 PNG / JPG</p>
  </main>
}
