import { templatePath } from '../routes'
import type { ReactNode } from 'react'
import { outputCount, type Project, type TemplateId } from '../model'
import { templateDefinitions } from '../templates/template-registry'
import { selectableTemplates } from '../templates/templates'

export function TemplateCatalog({ examples, cover, error, select }: {
  examples: Record<TemplateId, Project>
  cover: (id: TemplateId) => ReactNode
  error?: ReactNode
  select: (id: TemplateId) => void
}) {
  return <main className="shell public-page">
    <p className="eyebrow">Библиотека</p>
    <h1>Шаблоны серий</h1>
    <p className="lede">Сравните композиции на примере планировщика «Пункт».</p>
    <div className="catalog">
      {selectableTemplates.map(item => {
        const id = item.id as TemplateId
        return <article className="template-card" key={id}>
          <div className={`template-art ${id}`}>{cover(id)}</div>
          <div className="template-copy">
            <h2><a href={templatePath(id)} style={{ color: 'inherit', textDecoration: 'none' }} onClick={event => {
              if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              select(id)
            }}>{item.name}</a></h2><p>{templateDefinitions[id].description}</p>
            <div><small>{outputCount(examples[id])} КАДРОВ · 9∶16</small>
              <button onClick={() => select(id)}>Смотреть шаблон</button></div>
          </div>
        </article>
      })}
    </div>
    {error}
  </main>
}
