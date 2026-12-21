import { useEffect, useState } from 'react'
import './contacts.css'

import { Provider, supportEmail as address } from './provider'
const reasons = [
  ['Техническая поддержка', 'Проблема в работе СкринПак', 'M10 28v-4a14 14 0 0 1 28 0v7q0 10-12 10M10 24h6v12h-4q-5 0-5-6t3-6M38 24h-6v12h4q5 0 5-6t-3-6M22 41h4'],
  ['Предложения и идеи', 'Идея для улучшения СкринПак', 'M18 33c0-6-7-6-7-15a13 13 0 0 1 26 0c0 9-7 9-7 15zM19 38h10m-8 5h6M24 33V22l-5-5m5 5 5-5'],
  ['Сотрудничество', 'Предложение о сотрудничестве', 'M26 30a10 10 0 0 1-12-16l6-6a10 10 0 0 1 16 11M22 18a10 10 0 0 1 12 16l-6 6a10 10 0 0 1-16-11M18 30l12-12'],
]

function Letter() {
  return <svg className="contact-letter" viewBox="0 0 400 240" aria-hidden="true">
    <g fill="none" stroke="#efffc9" opacity=".18">
      {[76, 104, 132, 160, 188].map(r => <circle key={r} cx="200" cy="139" r={r}/>)}
    </g>
    <g transform="rotate(-10 200 130)" stroke="#172820" strokeWidth="3" strokeLinejoin="round">
      <path fill="#aecf50" d="M108 101 192 35Q200 29 208 35L292 101V213H108Z"/>
      <rect x="128" y="52" width="144" height="141" rx="10" fill="#fcfdf9"/>
      <path d="M148 78h57m-57 15h100m-100 15h85" strokeLinecap="round" strokeWidth="6"/>
      <path fill="#d8fa73" d="M108 101l92 62 92-62v104q0 9-9 9H117q-9 0-9-9Z"/>
      <path fill="#c6ed57" d="M110 211l82-61q8-6 16 0l82 61q-2 4-9 4H119q-7 0-9-4Z"/>
    </g>
    <g transform="rotate(12 276 71)">
      <circle cx="276" cy="71" r="35" fill="#c6b7ff" stroke="#172820" strokeWidth="3"/>
      <text x="276" y="84" textAnchor="middle" fill="#172820" fontSize="44" fontWeight="700">@</text>
    </g>
    <path fill="#d8fa73" d="M72 57q1 20 20 21-19 1-20 21-1-20-20-21 19-1 20-21M334 144q1 14 15 15-14 1-15 15-1-14-15-15 14-1 15-15"/>
  </svg>
}

export function Contacts() {
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => setMessage(''), 3000)
    return () => clearTimeout(timer)
  }, [message])
  async function copy() {
    try {
      await navigator.clipboard.writeText(address)
      setMessage('Скопировано')
    } catch {
      setMessage('Выделите и скопируйте адрес вручную')
    }
  }
  return <main className="contacts">
    <h1>Свяжитесь с нами</h1>
    <p>Есть вопрос, идея или заметили ошибку? Напишите нам.</p>
    <section className="contact-mail">
      <Letter />
      <span>Электронная почта</span>
      <h2>{address}
        <button aria-label="Скопировать адрес" onClick={copy}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            {message === 'Скопировано' ? <path d="m4 12 5 5L20 6"/> : <>
              <rect x="8" y="8" width="13" height="13" rx="3"/><path d="M5 16q-2 0-2-3V6q0-3 3-3h7q3 0 3 2"/>
            </>}
          </svg>
        </button>
      </h2>
      <div role="status">{message}</div>
      <a href={'mailto:' + address}>Написать письмо ↗</a>
    </section>
    <h2>С чем мы можем помочь?</h2>
    <div className="contact-reasons">
      {reasons.map(([label, subject, icon]) => <a key={subject} href={'mailto:' + address + '?subject=' + encodeURIComponent(subject)}>
        <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
          <path d={icon} fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        {label}
      </a>)}
    </div>
    <aside><h2>Возможно, ответ уже есть</h2><a href="/help">Центр помощи →</a></aside>
    <section className="contact-provider">
      <h2>Реквизиты исполнителя</h2>
      <div>
        <p><Provider /></p>
        <a href="/offer#refunds">Отказ от подписки и возврат оплаты →</a>
      </div>
    </section>
  </main>
}
