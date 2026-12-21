import { outputCount, type Project, type TemplateId } from '../model'
import { DemoFrames } from '../templates/demo-frames'
import { templateFor } from '../templates/templates'
import { TemplateLock } from '../templates/template-collection'
import { templateDefinitions } from '../templates/template-registry'

export function TemplateDetail({ id, demoProject, locked,
  disabled, start, upgrade, editing }: {
  id: TemplateId
  demoProject: Project
  locked?: boolean
  upgrade: () => void
  editing: boolean
  disabled: boolean
  start: () => void
}) {
  const template = templateFor(id)
  return <main className="shell public-page">
    <div className="page-heading"><div><h1>{template.name}</h1><p className="lede">{templateDefinitions[id].description}</p></div>
      {locked
        ? <a className="primary template-pro-link" href="/pricing" onClick={upgrade} target={editing ? "_blank" : undefined} rel={editing ? "opener" : undefined}><TemplateLock />Доступно с PRO</a>
        : <button className="primary" disabled={disabled} onClick={start}>Использовать шаблон</button>}
    </div>
    <section className="demo-board template-board">
      <div className="board-heading"><strong>Пример серии · Пункт</strong>
        <small>{outputCount(demoProject)} КАДРОВ</small></div>
      <div className="stage"><DemoFrames project={demoProject} label /></div>
    </section>
    <p className="caption">Вертикальная серия　 1080 × 1920 px　 PNG / JPG</p>
  </main>
}
