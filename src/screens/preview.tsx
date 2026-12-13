import { useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import punktIcon from '../../assets/brand/punkt-icon.png'
import measurements from '../../assets/templates/references/measurements.json'
import type { Project, Source } from '../model'
import { outputPlan } from '../templates/output-frames'
import { isSeriesComposition } from '../templates/template-registry'
import { FramePicture } from '../rendering/pictures'
import { templateFor, two } from '../templates/templates'
import { slotNumbers, type SourceSlot } from '../templates/series-layout'

const v3RailSpacing = { '--slide-gap-ratio': measurements.native.skip / measurements.native.frameWidth } as CSSProperties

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

export function Preview({ project, sources, prototype, onEdit, onExport, onAssignment, exportButton, firstAssignment }: {
  project: Project; sources: ReadonlyMap<string, Source>; prototype: boolean; onEdit: () => void; onExport: () => void
  onAssignment: (slot: SourceSlot) => void; exportButton: React.Ref<HTMLButtonElement>
  firstAssignment: React.Ref<HTMLButtonElement>
}) {
  const [position, setPosition] = useState(0)
  const rail = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; left: number; slide: number } | null>(null)
  const name = project.series.appName || 'Без названия'
  const { targets, missing, ready } = outputPlan(project, sources)
  const v3 = isSeriesComposition(project.template.id)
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
        <button className="primary" ref={exportButton} disabled={!ready} onClick={onExport}>Экспорт</button>
      </div>
      {!v3 && targets.some(target => !target.source) && <p role="status">
        Назначьте скриншоты всем кадрам во вкладке «Назначения», чтобы скачать серию.
      </p>}
      {missing.length > 0 && <section className="missing-assignments" aria-label="Незаполненные назначения">
        <p role="status">Назначьте исходники всем телефонам, чтобы скачать серию.</p>
        <ul>{missing.map((slot, index) => <li key={slot.key}>
          <button type="button" ref={index === 0 ? firstAssignment : undefined} className="primary" onClick={() => onAssignment(slot)}>Назначить исходник для {slotNumbers(slot)}</button>
          {slot.tiles.length > 1 && <small>Один исходник для обоих кадров</small>}
        </li>)}</ul>
      </section>}
      <section className="preview-series">
        <div className="board-heading"><strong>Вся серия</strong><small>{targets.length} КАДРОВ</small></div>
        <div className="mini-strip">{targets.map(target =>
          <button key={target.frame.id} className="plain" aria-label={`Показать кадр ${two(target.index + 1)}`}
            aria-current={target.index === position ? 'true' : undefined} onClick={() => {
              if (rail.current) scrollToSlide(rail.current, target.index)
            }}><FramePicture target={target} /></button>)}</div>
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
          <div className={`phone-rail${v3 ? ' v3-rail' : ''}`} ref={rail} tabIndex={0} aria-label="Лента скриншотов"
            style={v3 ? v3RailSpacing : undefined}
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
            {targets.map(target => <div className="phone-slide" key={target.frame.id}>
              <FramePicture target={target} />
            </div>)}
          </div>
          <div className="rail-dots" aria-hidden="true">{targets.map(target => <i key={target.frame.id} className={target.index === position ? 'active' : ''} />)}</div>
          <div className="store-about"><strong>О приложении</strong>{prototype && <p>Задачи, проекты и таймер фокуса.</p>}</div>
        </div>
        <div className="home-indicator" />
      </div>
    </div>
  </main>
}
