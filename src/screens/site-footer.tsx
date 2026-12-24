import React, { useState, type ReactNode } from 'react'

function FooterGroup({ title, children }: { title: string, children: ReactNode }) {
  const [expanded, setExpanded] = useState(false)
  return <section>
    <h2>{title}</h2>
    <button className="plain footer-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {title}<span aria-hidden="true">{expanded ? '−' : '+'}</span>
    </button>
    <div className="footer-links">{children}</div>
  </section>
}

export function SiteFooter({ openTemplates, disabled, logo }: { openTemplates: () => void, disabled: boolean, logo: string }) {
  return <footer className="shell footer">
    <div className="footer-columns">
      <div>
        <img src={logo} alt="СкринПак" />
        Скриншоты<br />для приложений
        <small>© {new Date().getFullYear()} СкринПак</small>
      </div>
      <FooterGroup title="Продукт">
        {disabled ? <span role="link" aria-disabled="true">Шаблоны</span> : <a href="/templates" onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          openTemplates()
        }}>Шаблоны</a>}
        <a href="/pricing">Тарифы</a>
        <a href="/requirements">Требования</a>
      </FooterGroup>
      <FooterGroup title="Поддержка">
        <a href="/help">Помощь</a>
        <a href="/contacts">Контакты</a>
        <a href="/offer#refunds">Оплата и возвраты</a>
      </FooterGroup>
      <FooterGroup title="Документы">
        <a href="/privacy">Политика</a>
        <a href="/agreement">Соглашение</a>
        <a href="/offer">Оферта</a>
      </FooterGroup>
      <button className="footer-up" aria-label="Наверх" onClick={() => window.scrollTo({
        top: 0, left: 0,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })}>↑</button>
    </div>
  </footer>
}
