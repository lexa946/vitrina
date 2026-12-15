import { useState } from 'react'
import { topics } from './help-data'
import first from '../../assets/brand/home-01.png'
import second from '../../assets/brand/home-02.png'
import third from '../../assets/brand/home-03.png'
import screen from '../../assets/punkt-screens/01-today.png'
import './help.css'

const questions = topics.flatMap(topic => topic.items.map(item => ({ topic, item })))
const popular = [15, 5, 1, 16, 20].map(index => questions[index])
const normalize = (text: string) => text.toLowerCase().replaceAll('ё', 'е')

export function Help({ openTemplates }: { openTemplates: () => void }) {
  const [query, setQuery] = useState('')
  const [guide, setGuide] = useState(false)
  const search = query.trim()
  const category = topics.find(topic => normalize(topic.name) === normalize(search))
  const words = normalize(search).split(/\s+/)
  const matches = search ? questions.filter(({ topic, item }) => {
    if (category) return category === topic
    const content = normalize([topic.name, ...item].join(' '))
    return words.every(word => content.includes(word))
  }) : popular
  return <main className="help">
    <section className="help-intro">
      <h1>Чем вам помочь?</h1>
      <label>
        <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
        <input type="search" aria-label="Поиск по помощи" placeholder="Найти ответ на вопрос…" value={query} onChange={e => setQuery(e.target.value)} />
        {query && <button className="plain" aria-label="Очистить поиск" onClick={() => setQuery('')}>×</button>}
      </label>
    </section>
    {!search && <>
      <section className={guide ? 'help-guide is-open' : 'help-guide'}>
        {!guide && <div className="help-art" aria-hidden="true">{[first, second, third].map(src => <img key={src} src={src} alt="" />)}</div>}
        <h2>{guide ? 'Первая серия за 4 шага' : 'Впервые в СкринПак?'}</h2>
        {!guide && <p>Соберите первую серию скриншотов за 4 шага.</p>}
        <button className={guide ? 'guide-close' : 'primary'} aria-expanded={guide}
          aria-label={guide ? 'Свернуть инструкцию' : undefined}
          onClick={() => setGuide(!guide)}>{guide ? '×' : 'Быстрый старт  →'}</button>
        {guide && <div className="help-steps">
          <ol>
            <li><div className="step-design" aria-hidden="true">
              <i/><i/><i/><b>✓</b>
            </div>Выберите шаблон</li>
            <li><div className="step-upload" aria-hidden="true">
              <img src={screen} alt=""/><b>↑</b>
            </div>Загрузите экраны</li>
            <li><div className="step-edit" aria-hidden="true">
              <strong>Заголовок</strong><span><i/><i/><i/><i/></span>
            </div>Настройте стиль</li>
            <li><div className="step-export" aria-hidden="true">
              {[first, second, third].map(src => <img key={src} src={src} alt=""/>)}<b>↓ ZIP</b>
            </div>Скачайте серию</li>
          </ol>
          <button className="primary" onClick={openTemplates}>Перейти к шаблонам →</button>
        </div>}
      </section>
      <h2>Разделы помощи</h2>
      <div className="help-grid">{topics.map(topic => <button key={topic.name} onClick={() => {
        setQuery(topic.name)
        window.scrollTo(0, 0)
      }}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={topic.icon}/></svg>
        <strong>{topic.name}</strong>{topic.description}
      </button>)}</div>
    </>}
    <section className="help-list">
      <h2 aria-live="polite">{search ? 'Найдено ответов — ' + matches.length : 'Частые вопросы'}</h2>
      {matches.map(({ topic, item: [title, answer] }) => <details key={title}>
        <summary>{title}</summary><p>{answer} {topic === topics[5] && <a href="/pricing.html">Тарифы</a>}</p>
      </details>)}
      {!matches.length && <p>Попробуйте другое слово, например «архив» или «черновик».</p>}
      {search && <button onClick={() => setQuery('')}>← Все разделы</button>}
    </section>
    <aside>
      <h2>Не нашли ответ?</h2>
      <a href="/contacts">Свяжитесь с нами →</a>
    </aside>
  </main>
}
