import { useState, type ReactNode } from 'react'
import logo from '../../assets/brand/skrinpak-logo.svg'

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

export function SiteFooter({ openTemplates, disabled }: { openTemplates: () => void, disabled: boolean }) {
  return <footer className="shell footer">
    <div className="footer-columns">
      <div>
        <img src={logo} alt="СкринПак" />
        Скриншоты<br />для приложений
        <small>© {new Date().getFullYear()} СкринПак</small>
      </div>
      <FooterGroup title="Продукт">
        <button className="plain" disabled={disabled} onClick={() => {
          openTemplates()
          window.scrollTo(0, 0)
        }}>Шаблоны</button>
        <a href="./pricing.html">Тарифы</a>
        <a href="/requirements">Требования</a>
      </FooterGroup>
      <FooterGroup title="Поддержка">
        <a href="/help">Помощь</a>
        <a href="/contacts">Контакты</a>
        <span>Оплата и возвраты</span>
      </FooterGroup>
      <FooterGroup title="Документы">
        <a href="/privacy">Политика</a>
        <a href="/agreement">Соглашение</a>
        <span>Оферта</span>
      </FooterGroup>
      <button className="footer-up" aria-label="Наверх" onClick={() => window.scrollTo(0, 0)}>↑</button>
    </div>
  </footer>
}
