import { useRef, useState, type PointerEvent } from 'react'
import punktIcon from '../../assets/brand/punkt-icon.png'
import { validCount, type Project, type Source } from '../model'
import { FramePicture } from '../pictures'
import { templateFor, two } from '../templates'

function nearestSlide(node: HTMLElement) {
  let distance = Infinity
  let nearest = 0
  Array.from(node.children).forEach((slide, index) => {
    const gap = Math.abs((slide as HTMLElement).offsetLeft - node.scrollLeft)
    if (gap < distance) { distance = gap; nearest = index }
  })
  return nearest
}

function scrollToSlide(node: HTMLElement, index: number) {
  const slide = node.children[Math.max(0, Math.min(index, node.children.length - 1))] as HTMLElement | undefined
  if (slide) node.scrollTo({
    left: slide.offsetLeft,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  })
}

export function Preview({ project, sources, prototype, onEdit, onExport }: {
  project: Project; sources: ReadonlyMap<string, Source>; prototype: boolean; onEdit: () => void; onExport: () => void
}) {
  const [position, setPosition] = useState(0)
  const rail = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; left: number; slide: number } | null>(null)
  const name = project.series.appName || 'Без названия'
  function finishDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const start = drag.current
    if (start?.id !== event.pointerId) return
    const node = event.currentTarget
    drag.current = null
    const distance = start.x - event.clientX
    const nearest = nearestSlide(node)
    const next = !cancelled && Math.abs(distance) >= 38 && nearest === start.slide
      ? start.slide + Math.sign(distance) : nearest
    delete node.dataset.dragging
    scrollToSlide(node, next)
  }
  return <main className="preview shell">
    <div>
      <p className="eyebrow">{name} · {templateFor(project.template.id).name}</p>
      <h1>Предпросмотр<br />в RuStore</h1>
      <p className="lede">Посмотрите, как серия будет выглядеть в карточке приложения на телефоне.</p>
      <div className="actions">
        <button onClick={onEdit}>Вернуться к редактированию</button>
        <button className="primary" disabled={!validCount(project.frames.length)} onClick={onExport}>Экспорт</button>
      </div>
      <section className="preview-series">
        <div className="board-heading"><strong>Вся серия</strong><small>{project.frames.length} КАДРОВ</small></div>
        <div className="mini-strip">{project.frames.map((frame, index) => {
          const source = sources.get(frame.sourceId)
          return source && <button key={frame.id} className="plain" aria-label={`Показать кадр ${two(index + 1)}`}
            aria-current={index === position ? 'true' : undefined} onClick={() => {
              if (rail.current) scrollToSlide(rail.current, index)
            }}><FramePicture target={{ project, frame, source, index }} /></button>
        })}</div>
      </section>
    </div>
    <div className="phone-stage">
      <p className="canvas-label">Карточка приложения</p>
      <div className="phone">
        <div className="phone-status"><strong>9:41</strong><i></i><span>▪ ▰</span></div>
        <div className="store-header"><strong>RuStore</strong></div>
        <div className="store-content">
          <div className="app-identity">{prototype ? <img src={punktIcon} alt="" /> : <span aria-hidden="true">{Array.from(name)[0]}</span>}
            <div><h2>{name}</h2>{prototype && <p>Планировщик задач</p>}</div></div>
          <div className="store-install">Установить</div>
          <h3>Скриншоты</h3>
          <div className="phone-rail" ref={rail} tabIndex={0} aria-label="Лента скриншотов"
            onScroll={event => setPosition(nearestSlide(event.currentTarget))}
            onKeyDown={event => {
              const node = event.currentTarget
              if (event.target !== node) return
              const slide = nearestSlide(node)
              const keys: Record<string, number> = {
                ArrowLeft: slide - 1, ArrowRight: slide + 1, Home: 0, End: node.children.length - 1,
              }
              if (!Object.hasOwn(keys, event.key)) return
              event.preventDefault()
              scrollToSlide(node, keys[event.key])
            }}
            onPointerDown={event => {
              if (event.pointerType !== 'mouse' || event.button !== 0 ||
                (event.target instanceof Element && event.target.closest('button'))) return
              const node = event.currentTarget
              drag.current = { id: event.pointerId, x: event.clientX, left: node.scrollLeft, slide: nearestSlide(node) }
              node.dataset.dragging = ''
              node.setPointerCapture(event.pointerId)
              event.preventDefault()
            }}
            onPointerMove={event => {
              const start = drag.current
              if (start?.id === event.pointerId) event.currentTarget.scrollLeft = start.left + start.x - event.clientX
            }}
            onPointerUp={finishDrag}
            onPointerCancel={event => finishDrag(event, true)}
            onLostPointerCapture={event => finishDrag(event, true)}>
            {project.frames.map((frame, index) => {
              const source = sources.get(frame.sourceId)
              return source && <div className="phone-slide" key={frame.id}><FramePicture target={{ project, frame, source, index }} /></div>
            })}
          </div>
          <div className="rail-dots" aria-hidden="true">{project.frames.map((frame, i) => <i key={frame.id} className={i === position ? 'active' : ''} />)}</div>
          <div className="store-about"><strong>О приложении</strong>{prototype && <p>Задачи, проекты и таймер фокуса.</p>}</div>
        </div>
        <div className="home-indicator" />
      </div>
    </div>
  </main>
}
