import { useState, type ReactNode } from 'react'
import type { TemplateId } from '../model'
import { selectableTemplates } from '../templates/templates'
import { templateDefinitions } from '../templates/template-registry'
import { errorText } from './api'
import { CabinetIcon } from './visual'

export function NewProject({ initialTemplate, initialName = '', preview, submit, tryTemplates, children }: {
  initialTemplate: TemplateId; initialName?: string; preview: (id: TemplateId) => ReactNode
  submit: (name: string, template: TemplateId) => Promise<void>; tryTemplates?: () => void; children?: ReactNode
}) {
  const [name, setName] = useState(initialName)
  const [template, setTemplate] = useState(initialTemplate)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  return <main className="shell public-page new-project" aria-labelledby="new-project-heading">
    <h1 id="new-project-heading">Новый проект</h1>
    <form onSubmit={async event => {
      event.preventDefault()
      if (busy || !name.trim()) return
      setProblem('')
      setBusy(true)
      try { await submit(name.trim(), template) }
      catch (reason) { setProblem(errorText(reason)) }
      finally { setBusy(false) }
    }}>
      <div className="new-project-name">
        <label htmlFor="new-project-name">Название проекта</label>
        <input id="new-project-name" aria-describedby="new-project-name-help" required maxLength={120} disabled={busy}
          value={name} onChange={event => setName(event.target.value)} />
        <p id="new-project-name-help">Это название будет видно в «Моих проектах».</p>
      </div>
      <fieldset disabled={busy} onFocus={event => {
        const radio = event.target
        if (!(radio instanceof HTMLInputElement) || radio.name !== 'template') return
        const card = radio.closest('.template-card')
        const grid = card?.parentElement
        if (card && grid && card.clientHeight + 12 <= grid.clientHeight) {
          card.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }}>
        <legend>Выберите шаблон</legend>
        <div className="new-project-grid">
          {selectableTemplates.map(item => {
            const id = item.id as TemplateId
            return <div key={id} className="template-card">
              <div className={`template-art ${id}`}>{preview(id)}</div>
              <label className="new-project-option">
                <input type="radio" name="template" value={id} checked={template === id}
                  aria-labelledby={`template-name-${id}`} aria-describedby={`template-description-${id}`} onChange={() => setTemplate(id)} />
                <strong id={`template-name-${id}`}>{item.name}</strong>
                <span id={`template-description-${id}`}>{templateDefinitions[id].description}</span>
              </label>
            </div>
          })}
        </div>
      </fieldset>
      {children}
      {problem && <p className="alert" role="alert">{problem}</p>}
      <div className="actions new-project-next">
        {tryTemplates && <button className="plain new-project-try" type="button" disabled={busy}
          onClick={tryTemplates}>Примерить на своих скриншотах</button>}
        <p>Далее — загрузка скриншотов.</p>
        <button className="primary" type="submit" disabled={busy || !name.trim()}>
          {busy ? 'Создаём…' : 'Создать проект'}<CabinetIcon name="arrow-right" />
        </button>
      </div>
    </form>
  </main>
}

