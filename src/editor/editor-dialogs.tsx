import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { frameOrder } from '../frame-order'
import { apply, outputCount, type Frame, type Placement, type Project, type Rect, type Source, type TemplateId } from '../model'
import { defaultPlacement, fullRect, validFitRect } from '../project-geometry'
import { FramePicture, SourcePicture } from '../rendering/pictures'
import { outputFrames } from '../templates/output-frames'
import { renderWarningMessage } from '../rendering/render-warning'
import { isSeriesComposition, templateKey } from '../templates/template-registry'
import { compose, contain, selectableTemplates, templateFor, two } from '../templates/templates'
import { sourceSlots, type Phone } from '../templates/series-layout'
import { work } from '../rendering/worker-client'
import * as session from './editor-session'

export function EditorDialog({ title, className, close, children }: {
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
        {side === 1 && selected === project.template.id
          ? <p className="caption">Выберите другой шаблон для сравнения.</p>
          : <div className="comparison-strip" key={item.template.id}>{outputFrames(item, sources).map(target =>
          <figure key={target.frame.id}>
            <FramePicture target={target} width={180}
              onRendered={side ? (warnings, rendered) => setWarnings(previous => ({ ...previous,
                [rendered.frame.id]: warnings.map(renderWarningMessage),
              })) : undefined} />
            <figcaption>{two(target.index + 1)}</figcaption>
          </figure>)}</div>}
        {isSeriesComposition(item.template.id) && <AssignmentSummary project={item} id={item.template.id} sources={sources} />}
      </section>)}
    </div>
    {outputFrames(candidate, sources).flatMap(({ frame, index }) => (warnings[frame.id] ?? []).map(message =>
      <p className="caption" key={frame.id + message}>Кадр {two(index + 1)} · {message}</p>))}
    <div className="editor-dialog-actions">
      <p className="caption">При возврате к шаблону «{templateFor(project.template.id).name}» его настройки восстановятся.</p>
      <div className="actions"><button onClick={close}>Отмена</button>
        <button className="primary" disabled={selected === project.template.id} onClick={() => confirm(selected)}>Применить шаблон</button></div>
    </div>
  </EditorDialog>
}

function AssignmentSummary({ project, id, sources }: {
  project: Project; id: Parameters<typeof sourceSlots>[1]; sources: ReadonlyMap<string, Source>
}) {
  const slots = sourceSlots(project, id)
  const assigned = slots.filter(slot => slot.frame && sources.has(slot.frame.sourceId))
  const outside = project.frames.filter(frame => !assigned.some(slot => slot.frame?.id === frame.id))
  return <div className="switch-assignment-summary">
    <p>{assigned.length} из {slots.length} позиций заполнено</p>
    {outside.length > 0 && <p><strong>Доступны вне серии</strong> · {outside.map(frame => sources.get(frame.sourceId)?.name).join(', ')}</p>}
  </div>
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export function FitDialog({ project, frame, source: original, close, confirm, v3 }: {
  project: Project; frame: Frame; source: Source; close: () => void
  confirm: (value: { rect: Rect; placement: Placement } | null, replacement?: Source) => void
  v3?: { index: number; phone: Phone; sources: ReadonlyMap<string, Source>; tiles?: number[]; outside?: boolean }
}) {
  const [replacement, setReplacement] = useState<Source>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const source = replacement ?? original
  const active = frame.fit?.placements?.[templateKey(project.template.id)]
  const [rect, setRect] = useState<Rect>(frame.fit?.rect ?? fullRect)
  const [placement, setPlacement] = useState(active ?? defaultPlacement)
  const [reset, setReset] = useState(false)
  const capture = useRef<{ id: number; x: number; y: number; rect: Rect; move: boolean } | null>(null)
  const pan = useRef<{ id: number; x: number; y: number; placement: Placement } | null>(null)
  const valid = validFitRect(rect, source)
  const command = { type: 'fit' as const, id: frame.id, source, template: project.template.id, value: reset ? null : { rect, placement } }
  const candidate = valid ? apply(project, replacement ? {
    type: 'replaceFit', id: frame.id, source, template: project.template.id, value: command.value,
  } : command) : project
  const sourceIndex = project.frames.indexOf(frame)
  const index = v3 ? sourceIndex : frameOrder(project).indexOf(frame)
  const nextFrame = candidate.frames[sourceIndex]
  const dimensions = v3 && { x: 0, y: 0, width: v3.phone.width / 4, height: v3.phone.height / 4 }
  const scene = dimensions && v3 ? {
    box: dimensions, image: contain(dimensions, source.width * rect.width, source.height * rect.height),
    rotation: { degrees: v3.phone.rotationDegrees }, detailOutside: false,
  } : compose(candidate.template, nextFrame, source, candidate.series, index, outputCount(candidate))
  const previewSources = replacement && v3 ? new Map(v3.sources).set(replacement.id, replacement) : v3?.sources
  const targets = previewSources ? outputFrames(candidate, previewSources) : undefined
  const target = targets ? targets[v3!.index] : { project: candidate, frame: nextFrame, source, index }
  const affected = v3?.tiles && targets ? v3.tiles.map(number => targets[number - 1]) : [target]
  const point = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: clamp((event.clientX - box.left) / box.width, 0, 1),
      y: clamp((event.clientY - box.top) / box.height, 0, 1) }
  }
  return <EditorDialog title="Редактировать скриншот" className="fit-dialog" close={close}>
    <p className="caption">Кадр {two((v3?.index ?? index) + 1)} · {source.name}</p>
    {v3?.tiles && v3.tiles.length > 1 && <p className="alert">Изменения применятся к кадрам {v3.tiles.map(two).join('–')}.</p>}
    <label className="fit-replace button-surface"><span>Заменить файл</span><input aria-label="Заменить файл" type="file" accept="image/png,image/jpeg" disabled={loading}
      onChange={async event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (!file) return
        request.current?.abort()
        const controller = new AbortController()
        request.current = controller
        setLoading(true)
        setError('')
        try {
          const next = await work('import', { file, draftId: project.id }, controller.signal, 2) as Source
          if (controller.signal.aborted) return
          setReplacement(next)
          setRect(fullRect)
          setPlacement(defaultPlacement)
          setReset(false)
        } catch (reason) {
          if (!controller.signal.aborted) setError(session.messageFor(reason))
        } finally { if (!controller.signal.aborted) setLoading(false) }
      }} /></label>
    {loading && <p role="status">Проверяем файл…</p>}
    {error && <p role="alert" className="alert">{error} Выберите файл ещё раз.</p>}
    {replacement && <p className="fit-replacement-notice">После «Применить» новый файл заменит {original.name}, а прежняя подгонка сбросится. Крестик вернёт исходный файл и его настройки.</p>}
    <div className="editor-comparison">
      <section><strong>{replacement ? 'Новый исходник' : 'Исходник и область обрезки'}</strong>
        <div className="fit-source" style={{ aspectRatio: source.width / source.height }}
          onPointerDown={event => {
            if (event.button !== 0) return
            const move = event.altKey
            if (move && !(event.target instanceof Element && event.target.classList.contains('fit-outline'))) return
            const start = point(event)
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
        <p className="caption fit-hint">Нарисуйте область заново. Alt + перетаскивание передвигает рамку.</p>
      </section>
      <section><strong>Предпросмотр · {v3?.tiles?.length ? `кадры ${v3.tiles.map(two).join('–')}` : `кадр ${two((v3?.index ?? index) + 1)}`}</strong>
        <div className={`fit-result${affected.length > 1 ? ' shared' : ''}`}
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
            const freeX = Math.abs(scene.box.width - scene.image.width * (v3 ? placement.zoom : 1)) / 2
            const freeY = Math.abs(scene.box.height - scene.image.height * (v3 ? placement.zoom : 1)) / 2
            setPlacement({ ...start.placement,
              offsetX: freeX ? clamp(start.placement.offsetX + (Math.cos(angle) * dx + Math.sin(angle) * dy) / freeX, -1, 1) : 0,
              offsetY: freeY ? clamp(start.placement.offsetY + (Math.cos(angle) * dy - Math.sin(angle) * dx) / freeY, -1, 1) : 0 })
            setReset(false)
          }} onLostPointerCapture={() => { pan.current = null }}>
          {v3?.outside ? <div className="fit-result-empty" role="status">
            <div className="fit-result-empty-art" aria-hidden="true"><span className="fit-result-empty-frame"><i /><i /><i /></span><span className="fit-result-empty-plus">＋</span></div>
            <strong>Скриншот пока вне серии</strong>
            <p>Назначьте ему позицию, чтобы увидеть результат на кадре.</p>
          </div> :
            <div className="fit-result-frames">{affected.map(item => <FramePicture key={item.frame.id} target={item} width={270} priority={6} live />)}</div>}
        </div>
        <p className="caption fit-hint">Перетащите скриншот в нужное положение.</p>
      </section>
    </div>
    {scene.detailOutside && <p className="alert">Выноска выходит за основную обрезку и показывает фрагмент оригинала.</p>}
    <div className="fit-controls">
      {([['zoom', 'Масштаб', 1, 3], ['offsetX', 'По горизонтали', -1, 1],
        ['offsetY', 'По вертикали', -1, 1]] as const).map(([field, label, min, max]) =>
        <label key={field}>{label}<input type="range" min={min} max={max} step="0.01" value={placement[field]}
          onChange={event => { setReset(false); setPlacement({ ...placement, [field]: Number(event.target.value) }) }} /></label>)}
    </div>
    <div className="editor-dialog-actions">
      <button onClick={() => { setRect(fullRect); setPlacement(defaultPlacement); setReset(true) }}>Сбросить</button>
      <button className="primary fit-apply" disabled={!valid || loading} onClick={() => confirm(command.value, replacement)}>Применить</button>
    </div>
  </EditorDialog>
}
