import { useEffect, type ReactNode } from 'react'
import { supportEmail as email } from './provider'
import './legal-document.css'

type DocumentProps = {
  title: string
  contact: string
  sections: { id: string; title: string; text: ReactNode[] }[]
  children?: ReactNode
}

export function LegalDocument({ title, contact, sections, children }: DocumentProps) {
  useEffect(() => {
    const id = location.hash.slice(1)
    if (sections.some(section => section.id === id)) document.getElementById(id)?.scrollIntoView()
  }, [sections])
  return <main className="legal">
    <header>
      <h1>{title}</h1>
    </header>
    <div className="legal-body">
      <nav aria-label="Содержание документа">
        <strong>Содержание</strong>
        {sections.map(({ id, title }) => <a key={id} href={'#' + id}>{title}</a>)}
      </nav>
      <article>
        {children}
        {sections.map(({ id, title, text }) => <section key={id} id={id}>
          <h2>{title}</h2>
          {text.map((line, index) => <p key={index}>{line}</p>)}
        </section>)}
        <aside>
          <strong>{contact}</strong>
          <a href={'mailto:' + email}>{email} ↗</a>
        </aside>
      </article>
    </div>
  </main>
}
