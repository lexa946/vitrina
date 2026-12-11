import type { ReactNode } from 'react'
import { outputCount, validCount, type Project, type TemplateId } from '../model'
import { isSeriesComposition } from '../templates/template-registry'
import { TrialAssignments, TrialControls, TrialFrames, useTemplateTry } from '../templates/template-try'
import { editorV2Write, selectableTemplates } from '../templates/templates'

export function TemplateCatalog({ trial, projects, examples, descriptions, cover, error, select, start }: {
  trial: ReturnType<typeof useTemplateTry>
  projects: ReadonlyMap<TemplateId, Project>
  examples: Record<TemplateId, Project>
  descriptions: Record<TemplateId, string>
  cover: (id: TemplateId) => ReactNode
  error?: ReactNode
  select: (id: TemplateId) => void
  start: (id: TemplateId) => void
}) {
  return <main className="shell public-page">
    <p className="eyebrow">Библиотека</p>
    <h1>Шаблоны серий</h1>
    <p className="lede">Сравните композиции на примере планировщика «Пункт».</p>
    {editorV2Write && <TrialControls trial={trial} />}
    <div className="catalog">
      {selectableTemplates.map(item => {
        const id = item.id as TemplateId
        return <article className="template-card" key={id}>
          <div className={`template-art ${id}`}>{cover(id)}</div>
          <div className="template-copy">
            <h2>{trial.files.length ? <button className="plain template-title-link" onClick={() => select(id)}>{item.name}</button>
              : item.name}</h2><p>{descriptions[id]}</p>
            <div><small>{outputCount(projects.get(id) ?? examples[id])} КАДРОВ · 9∶16</small><button disabled={trial.busy} onClick={() => {
              if (trial.files.length) { start(id); return }
              select(id)
            }}>{trial.files.length ? (isSeriesComposition(id) || validCount(trial.files.length)) ? 'Открыть в редакторе' : 'Продолжить загрузку'
              : 'Смотреть шаблон'}</button></div>
          </div>
        </article>
      })}
    </div>
    {trial.files.length > 0 && <section className="trial-preview">
      <div className="board-heading"><h2>Примерка серии</h2><select aria-label="Шаблон примерки" value={trial.selected}
        onChange={event => trial.setSelected(event.target.value as TemplateId)}>
        {selectableTemplates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></div>
      <TrialFrames key={trial.selected} project={projects.get(trial.selected)!} files={trial.files} />
      <TrialAssignments project={projects.get(trial.selected)!} trial={trial} />
    </section>}
    {error}
  </main>
}
