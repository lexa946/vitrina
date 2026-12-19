import { useContext, useRef, useState, type ReactNode } from 'react'
import { PlanContext } from './plan'
import { canUseTemplate } from './contracts'
import type { TemplateId } from '../model'
import { TemplateCollection, TemplateLock, type TemplateItem } from '../templates/template-collection'
import { templateDefinitions } from '../templates/template-registry'
import { errorText } from './api'
import { CabinetIcon } from './visual'

export function NewProject({ initialTemplate, initialName = '', preview, submit, children }: {
  initialTemplate: TemplateId; initialName?: string; preview: (id: TemplateId) => ReactNode
  submit: (name: string, template: TemplateId) => Promise<void>; children?: ReactNode
}) {
  const account = useContext(PlanContext)
  const [name, setName] = useState(initialName)
  const nameInput = useRef<HTMLInputElement>(null)
  const [nameMissing, setNameMissing] = useState(false)
  const [template, setTemplate] = useState<TemplateId>(canUseTemplate(initialTemplate, account) ? initialTemplate : 'clean')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const selected = canUseTemplate(template, account) ? template : 'clean'
  function renderTemplate(item: TemplateItem, locked: boolean) {
    const id = item.id as TemplateId

    return <div key={id} className={locked ? 'template-card is-locked' : 'template-card'}>
      <div className={`template-art ${id}`}>{preview(id)}</div>
      <label className="new-project-option">
        <input type="radio" disabled={locked} name="template" value={id} checked={selected === id}
          aria-labelledby={`template-name-${id}`} aria-describedby={`template-description-${id}`} onChange={() => setTemplate(id)} />
        {locked && <TemplateLock />}
        <strong id={`template-name-${id}`}>{item.name}</strong>
        <span id={`template-description-${id}`}>{templateDefinitions[id].description}</span>
      </label>
    </div>
  }
  return <main className="shell public-page new-project" aria-labelledby="new-project-heading">
    <h1 id="new-project-heading">Новый проект</h1>
    <form noValidate onSubmit={async event => {
      event.preventDefault()
      if (busy) return
      setProblem('')
      if (!name.trim()) {
        setNameMissing(true)
        nameInput.current?.focus()
        return
      }
      setBusy(true)
      try { await submit(name.trim(), selected) }
      catch (reason) { setProblem(errorText(reason)) }
      finally { setBusy(false) }
    }}>
      <div className="new-project-name">
        <label htmlFor="new-project-name">Название проекта</label>
        <input id="new-project-name" aria-describedby="new-project-name-help" required maxLength={120} disabled={busy}
          ref={nameInput} aria-invalid={nameMissing} value={name} onChange={event => {
            setName(event.target.value)
            if (event.target.value.trim()) setNameMissing(false)
          }} />
        <p id="new-project-name-help" aria-live="polite">
          {nameMissing ? 'Введите название проекта.' : 'Это название будет видно в «Моих проектах».'}
        </p>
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
          <TemplateCollection>{renderTemplate}</TemplateCollection>
        </div>
      </fieldset>
      {children}
      {problem && <p className="alert" role="alert">{problem}</p>}
      <div className="actions new-project-next">
        <p>Далее — загрузка скриншотов.</p>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Создаём…' : 'Создать проект'}<CabinetIcon name="arrow-right" />
        </button>
      </div>
    </form>
  </main>
}

