import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { apply, defaultPlacement, fullRect, validFitRect, type Frame, type Placement, type Project, type Rect, type Source, type TemplateId } from './model'
import { FramePicture, SourcePicture } from './pictures'
import { templateKey } from './template-registry'
import { compose, selectableTemplates, templateFor, two } from './templates'

function EditorDialog({ title, className, close, children }: {
  title: string; className: string; close: () => void; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} className={`export-dialog editor-dialog ${className}`} aria-label={title}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-heading"><h2>{title}</h2><button className="icon-btn" onClick={close} aria-label="Закрыть">×</button></div>
    {children}
  </dialog>
}

export function TemplateSwitch({ project, sources, close, confirm }: {
  project: Project; sources: ReadonlyMap<string, Source>; close: () => void; confirm: (id: TemplateId) => void
}) {
  const [selected, setSelected] = useState(project.template.id)
  const [warnings, setWarnings] = useState<Record<string, string[]>>({})
  const candidate = useMemo(() => apply(project, { type: 'template', id: selected, base: project }), [project, selected])
  return <EditorDialog title="Сменить шаблон" className="switch-dialog" close={close}>
    <p className="caption">Сравните оформление серии на тех же скриншотах.</p>
    <div className="editor-comparison">
      {[project, candidate].map((item, side) => <section key={side}>
        <div className="board-heading"><strong>{side ? 'Выбранный шаблон' : 'Текущий шаблон'}</strong>
          {side ? <select aria-label="Выбранный шаблон" value={selected} onChange={event => {
            setWarnings({})
            setSelected(event.target.value as TemplateId)
          }}>{selectableTemplates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}</select>
            : <span>{templateFor(item.template.id).name}</span>}</div>
        <div className="comparison-strip" key={item.template.id}>{item.frames.map((frame, index) => {
          const source = sources.get(frame.sourceId)
          return source && <figure key={frame.id}>
            <FramePicture target={{ project: item, frame, source, index }} width={180}
              onWarnings={side ? messages => setWarnings(previous => ({ ...previous, [frame.id]: messages })) : undefined} />
            <figcaption>{two(index + 1)}</figcaption>
          </figure>
        })}</div>
      </section>)}
    </div>
    {candidate.frames.flatMap((frame, index) => (warnings[frame.id] ?? []).map(message =>
      <p className="caption" key={frame.id + message}>Кадр {two(index + 1)} · {message}</p>))}
    <div className="editor-dialog-actions">
      <p className="caption">Боковая подпись видна в «Сдвиге», выноска — в «Крупном плане». Размещение хранится отдельно для каждого шаблона.</p>
      <div className="actions"><button onClick={close}>Отмена</button>
        <button className="primary" disabled={selected === project.template.id} onClick={() => confirm(selected)}>Применить шаблон</button></div>
    </div>
  </EditorDialog>
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export function FitDialog({ project, frame, source, close, confirm }: {
  project: Project; frame: Frame; source: Source; close: () => void
  confirm: (value: { rect: Rect; placement: Placement } | null) => void
}) {
  const active = frame.fit?.placements?.[templateKey(project.template.id)]
  const [rect, setRect] = useState<Rect>(frame.fit?.rect ?? fullRect)
  const [placement, setPlacement] = useState(active ?? defaultPlacement)
  const [reset, setReset] = useState(false)
  const capture = useRef<{ id: number; x: number; y: number; rect: Rect; move: boolean } | null>(null)
  const pan = useRef<{ id: number; x: number; y: number; placement: Placement } | null>(null)
  const valid = validFitRect(rect, source)
  const command = { type: 'fit' as const, id: frame.id, source, template: project.template.id, value: reset ? null : { rect, placement } }
  const candidate = valid ? apply(project, command) : project
  const index = project.frames.indexOf(frame)
  const nextFrame = candidate.frames[index]
  const scene = compose(candidate.template, nextFrame, source, candidate.series, index, candidate.frames.length)
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: clamp((event.clientX - box.left) / box.width, 0, 1),
      y: clamp((event.clientY - box.top) / box.height, 0, 1) }
  }
  return <EditorDialog title="Подгонка скриншота" className="fit-dialog" close={close}>
    <p className="caption">Кадр {two(index + 1)} · {source.name}</p>
    <div className="editor-comparison">
      <section><strong>Оригинал и область обрезки</strong>
        <div className="fit-source" style={{ aspectRatio: source.width / source.height,
          width: `min(100%, ${350 * source.width / source.height}px)` }}
          onPointerDown={event => {
            if (event.button !== 0) return
            const start = point(event)
            const move = event.target instanceof Element && event.target.classList.contains('fit-outline') &&
              rect.width < 1 && rect.height < 1 && event.altKey
            capture.current = { ...start, id: event.pointerId, rect, move }
            event.currentTarget.setPointerCapture(event.pointerId)
          }} onPointerMove={event => {
            const start = capture.current
            if (start?.id !== event.pointerId) return
            const next = point(event)
            if (start.move) {
              setRect({ ...start.rect, x: clamp(start.rect.x + next.x - start.x, 0, 1 - start.rect.width),
                y: clamp(start.rect.y + next.y - start.y, 0, 1 - start.rect.height) })
              setReset(false)
            } else {
              const selected = { x: Math.min(start.x, next.x), y: Math.min(start.y, next.y),
                width: Math.abs(next.x - start.x), height: Math.abs(next.y - start.y) }
              if (validFitRect(selected, source)) { setRect(selected); setReset(false) }
            }
          }} onLostPointerCapture={() => { capture.current = null }}>
          <SourcePicture source={source} />
          <span className="fit-outline" style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`,
            width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }} />
          {frame.detail && <span className="fit-detail-outline" title="Область выноски из оригинала"
            style={{ left: `${frame.detail.rect.x * 100}%`, top: `${frame.detail.rect.y * 100}%`,
              width: `${frame.detail.rect.width * 100}%`, height: `${frame.detail.rect.height * 100}%` }} />}
        </div>
        <p className="caption">Нарисуйте область заново. Alt + перетаскивание передвигает рамку.</p>
      </section>
      <section><strong>Результат в шаблоне · {templateFor(project.template.id).name}</strong>
        <div className="fit-result"
          onPointerDown={event => {
            if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button'))) return
            pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, placement }
            event.currentTarget.setPointerCapture(event.pointerId)
          }} onPointerMove={event => {
            const start = pan.current
            if (start?.id !== event.pointerId) return
            const scale = 270 / event.currentTarget.clientWidth
            const angle = scene.rotation.degrees * Math.PI / 180
            const dx = (event.clientX - start.x) * scale, dy = (event.clientY - start.y) * scale
            const freeX = Math.abs(scene.box.width - scene.image.width) / 2
            const freeY = Math.abs(scene.box.height - scene.image.height) / 2
            setPlacement({ ...start.placement,
              offsetX: freeX ? clamp(start.placement.offsetX + (Math.cos(angle) * dx + Math.sin(angle) * dy) / freeX, -1, 1) : 0,
              offsetY: freeY ? clamp(start.placement.offsetY + (Math.cos(angle) * dy - Math.sin(angle) * dx) / freeY, -1, 1) : 0 })
            setReset(false)
          }} onLostPointerCapture={() => { pan.current = null }}>
          <FramePicture target={{ project: candidate, frame: nextFrame, source, index }} width={270} priority={6} live />
        </div>
        <p className="caption">Перетащите скриншот в нужное положение.</p>
      </section>
    </div>
    {scene.detailOutside && <p className="alert">Выноска выходит за основную обрезку и показывает фрагмент оригинала.</p>}
    <div className="fit-controls">
      {([['zoom', 'Масштаб', 1, 3], ['offsetX', 'По горизонтали', -1, 1],
        ['offsetY', 'По вертикали', -1, 1]] as const).map(([field, label, min, max]) =>
        <label key={field}>{label}<input type="range" min={min} max={max} step="0.01" value={placement[field]}
          onChange={event => { setReset(false); setPlacement({ ...placement, [field]: Number(event.target.value) }) }} /></label>)}
    </div>
    <details className="fit-coordinates"><summary>Координаты обрезки</summary><div className="fit-controls">
      {([['x', 'Слева'], ['y', 'Сверху'], ['width', 'Ширина'], ['height', 'Высота']] as const).map(([field, label]) =>
        <label key={field}>{label}, %<input type="number" min="0" max="100" step="any" value={Math.round(rect[field] * 10000) / 100}
          onChange={event => { setReset(false); setRect({ ...rect, [field]: Number(event.target.value) / 100 }) }} /></label>)}
    </div></details>
    <div className="editor-dialog-actions">
      <button onClick={() => { setRect(fullRect); setPlacement(defaultPlacement); setReset(true) }}>Сбросить</button>
      <div className="actions"><button onClick={close}>Отмена</button>
        <button className="primary" disabled={!valid} onClick={() => confirm(command.value)}>Применить</button></div>
    </div>
  </EditorDialog>
}
