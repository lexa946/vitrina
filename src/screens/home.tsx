import React, { useState } from 'react'
import { paths, templatePath } from '../routes'
import { minFrames, maxFrames } from '../project-invariants'
import layout from '../../assets/templates/manifests/templates.v1.json'

const examples = [
  ['clean', 'Чистый фокус', 'Светлый фон и рамка смартфона'],
  ['red-ribbon', 'Красная лента', 'Красная лента на общем фоне серии'],
  ['geometry', 'Конструктор', 'Яркие геометрические фигуры'],
] as const

const steps = [
  ['Выберите шаблон', 'Сравните, как выглядят одни и те же экраны в разных стилях.'],
  ['Загрузите экраны', 'Добавьте снимки в PNG или JPG. Первым поставьте экран с главной функцией.'],
  ['Добавьте подписи', 'Расскажите о каждой функции в одной короткой фразе. Подберите цвет фона и текста.'],
  ['Скачайте серию', 'Проверьте порядок кадров и скачайте ZIP. Перед загрузкой скриншотов в Рустор распакуйте архив.'],
]

const features = [
  ['Рамка смартфона', 'Выберите шаблон с рамкой, чтобы показать экран целиком, или без неё, чтобы выделить детали интерфейса.'],
  ['Заголовки', 'Проверьте, как читаются подписи на соседних кадрах. В разделе «Тексты серии» можно отредактировать их все сразу.'],
  ['Общий фон', 'Свяжите несколько экранов в одну композицию. Подберите палитру под цвета приложения.'],
]

function Features() {
  const [active, select] = useState(0)
  return <section className="home-features">
    <div>
      <h2>Оформление серии</h2>
      {features.map(([title, text], i) => <button key={title} aria-pressed={i === active} onClick={() => select(i)}>
        <strong>{title}</strong><span>{text}</span>
      </button>)}
    </div>
    <div className="feature-preview">
      {active === 2 ? <img loading="lazy" src="/home/red-ribbon.webp" alt="Общий фон в шаблоне «Красная лента»"/> :
        [0, 1, 2].map(i => <img key={i} loading="lazy" src={`/home/after${i + active}.webp`}
          alt={layout.demo.headlines[i + active]}/>)}
    </div>
  </section>
}

const questions = [
  ['Можно ли бесплатно оформить скриншоты для Рустор?', <>Да, три базовых шаблона и экспорт доступны бесплатно. Сравнить возможности можно на странице <a href={paths.pricing}>тарифов</a>.</>],
  ['Нужно ли устанавливать программу?', 'Редактор работает в браузере. Начать можно без регистрации, а для знакомства с инструментами есть пример с готовыми экранами.'],
  ['Сколько экранов можно оформить за раз?', `В СкринПаке можно собрать серию от ${minFrames} до ${maxFrames} кадров. Для начала покажите основной сценарий, например создание задачи, выбор даты и просмотр плана на неделю.`],
  ['Как добавить рамку телефона на скриншот?', <>Откройте шаблон <a href={templatePath('clean')}>«Чистый фокус»</a> и загрузите снимки экрана. Редактор поместит их в рамки автоматически.</>],
  ['Какой формат выбрать для экспорта?', 'Для мелкого текста и тонких линий выбирайте PNG. Для экранов с фотографиями попробуйте JPG, чтобы уменьшить вес файла.'],
  ['Можно ли продолжить работу позже?', 'Гостевой черновик хранится в этом браузере на этом устройстве. Для работы с облачным проектом с разных устройств войдите в один и тот же аккаунт.'],
] as const

export function Home({ disabled, canRestore, start, tryDemo, restore, removeDraft }: {
  disabled: boolean
  canRestore: boolean
  start: () => void
  tryDemo: () => void
  restore: () => void
  removeDraft: () => void
}) {
  return <main className="landing">
    <div className="home shell">
    <div className="home-copy">
      <p className="eyebrow">Для Android-приложений</p>
      <h1>Редактор скриншотов для RuStore</h1>
      <p className="lede">Выберите шаблон, загрузите экраны приложения и добавьте заголовки. Скачайте готовую серию для карточки в магазине прямо из браузера.</p>
      <div className="actions">
        <button className="primary" disabled={disabled} onClick={canRestore ? restore : start}>
          {canRestore ? 'Продолжить черновик' : 'Создать серию'}
        </button>
        <button onClick={tryDemo}>Попробовать на примере</button>
      </div>
      {canRestore && <button className="plain delete-draft" disabled={disabled} onClick={removeDraft}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7" />
        </svg>
        Удалить черновик
      </button>}
      <p className="workflow">PNG / JPG　·　1080 × 1920 px　·　ZIP</p>
    </div>
    <section className="demo-board" aria-label="Пример серии Пункт">
      <div className="board-heading"><strong><img src="/home/punkt.webp" alt="" /> Пункт · Планировщик задач</strong><small>ПРИМЕР СЕРИИ</small></div>
      <div className="board-section originals">
        <div className="board-heading"><strong>До · Экраны приложения</strong><small>5 ИСХОДНИКОВ</small></div>
        <div className="five">{['Сегодня', 'Календарь', 'Проекты', 'Фокус', 'Прогресс'].map((name, i) => <img src={`/home/before${i}.webp`} alt={name} key={name} />)}</div>
      </div>
      <div className="board-section">
        <div className="board-heading"><strong>После · Серия для RuStore</strong><small>ЧИСТЫЙ ФОКУС</small></div>
        <div className="five">{layout.demo.headlines.map((title, i) => <figure key={title}><img className="frame-picture" src={`/home/after${i}.webp`} alt={title}/></figure>)}</div>
      </div>
      <div className="board-heading"><small>5 КАДРОВ</small><small>9:16</small></div>
    </section>
    </div>
    <div className="home-content shell">
      <section>
        <div className="home-row"><h2>Шаблоны скриншотов для RuStore</h2><a href={paths.catalog}>Все шаблоны →</a></div>
        <div className="home-cards">
          {examples.map(([id, name, alt]) => <a key={id} href={templatePath(id)}>
            <img loading="lazy" decoding="async" src={`/home/${id}.webp`} alt={alt}/>
            <strong>{name} <span aria-hidden="true">↗</span></strong>
          </a>)}
        </div>
      </section>
      <section>
        <h2>Как создать скриншоты для RuStore</h2>
        <ol>{steps.map(([title, text], i) => <li key={title}>
          <code>0{i + 1}</code><h3>{title}</h3><p>{text}</p>
        </li>)}</ol>
      </section>
      <Features/>
      <section className="home-pair">
        <div><h2>Требования RuStore к скриншотам для телефонов</h2>
          <p>Покажите реальные функции приложения. Выберите для всех кадров одну ориентацию. СкринПак экспортирует вертикальные изображения 1080 × 1920 px.</p>
          <a href={paths.requirements}>Проверить серию перед публикацией →</a>
        </div>
        <dl>{[['Максимальный размер', '2160 × 3840 px'], ['Формат', 'PNG или JPG'], ['Вес файла', 'До 3 МБ'], ['Язык текста', 'Русский или английский']].map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>
      <section>
        <div className="home-row"><h2>Частые вопросы</h2><a href={paths.help}>Центр помощи →</a></div>
        <div className="home-faq">
          {[questions.slice(0, 3), questions.slice(3)].map(group =>
            <div key={group[0][0]}>
              {group.map(([question, answer]) => <details key={question}>
                <summary>{question}</summary><p>{answer}</p>
              </details>)}
            </div>)}
        </div>
      </section>
      <section className="home-end">
        <h2>Подготовьте серию для публикации в RuStore</h2>
        <a href={paths.catalog}>Выбрать шаблон →</a>
      </section>
    </div>
  </main>
}
