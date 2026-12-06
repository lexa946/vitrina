import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { cropRect, cropScale } from './crop'
import type { Rect, Source } from '../model'
import { SourcePicture } from '../rendering/pictures'
import { contain } from '../templates/templates'

type Point = { x: number; y: number }
const center = (rect: Rect): Point => ({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 })

export function CropDialog({ source, initial, onApply, onClose }: {
  source: Source; initial?: Rect; onApply: (rect: Rect) => void; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; start: Point; initial: Rect; scale: number; move: boolean } | null>(null)
  const [box, setBox] = useState<Rect>()
  const [ready, setReady] = useState<boolean>()
  const [attempt, setAttempt] = useState(0)
  const [rect, setRect] = useState(() => initial ?? cropRect(source, .5, .5, .55))
  const scale = cropScale(source, rect)
  useEffect(() => {
    dialog.current?.showModal()
    const node = viewport.current!
    const resize = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width && height) setBox(contain({ x: 0, y: 0, width, height }, source.width, source.height))
    })
    resize.observe(node)
    return () => resize.disconnect()
  }, [source])

  function point(event: PointerEvent<HTMLDivElement>): Point {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
  }

  return <dialog ref={dialog} className="crop-dialog" onCancel={event => { event.preventDefault(); onClose() }} aria-labelledby="crop-title">
    <div className="dialog-heading">
      <div>
        <h2 id="crop-title">Область увеличения</h2>
        <p>Перетащите рамку на нужную деталь или нарисуйте область заново.</p>
      </div>
      <button className="icon-btn" onClick={onClose} aria-label="Закрыть выбор области">×</button>
    </div>
    <div className="crop-viewport" ref={viewport}>
      {box && <div className="crop-image" role="group" tabIndex={ready ? 0 : -1}
        aria-label="Рамка на исходном экране" aria-describedby="crop-keys"
        style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        onPointerDown={event => {
          if (!ready || event.button !== 0 || drag.current) return
          event.currentTarget.focus()
          event.currentTarget.setPointerCapture(event.pointerId)
          const start = point(event)
          const move = start.x >= rect.x && start.x <= rect.x + rect.width &&
            start.y >= rect.y && start.y <= rect.y + rect.height
          drag.current = { pointerId: event.pointerId, start, initial: rect, scale, move }
          if (!move) setRect(cropRect(source, start.x, start.y, scale))
        }}
        onPointerMove={event => {
          const gesture = drag.current
          if (!gesture || gesture.pointerId !== event.pointerId) return
          const end = point(event)
          const dx = end.x - gesture.start.x
          const dy = end.y - gesture.start.y
          if (gesture.move) {
            const { x, y } = center(gesture.initial)
            setRect(cropRect(source, x + dx, y + dy, gesture.scale))
            return
          }
          if (Math.abs(dx) * box.width + Math.abs(dy) * box.height < 6) return
          const desiredScale = Math.max(Math.abs(dx) / gesture.initial.width, Math.abs(dy) / gesture.initial.height) * gesture.scale
          setRect(cropRect(source, (end.x + gesture.start.x) / 2, (end.y + gesture.start.y) / 2, desiredScale))
        }}
        onLostPointerCapture={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
        onKeyDown={event => {
          const current = center(rect)
          const step = event.shiftKey ? .05 : .01
          switch (event.key) {
            case 'ArrowLeft': current.x -= step; break
            case 'ArrowRight': current.x += step; break
            case 'ArrowUp': current.y -= step; break
            case 'ArrowDown': current.y += step; break
            default: return
          }
          event.preventDefault()
          setRect(cropRect(source, current.x, current.y, scale))
        }}>
        <SourcePicture key={attempt} source={source} onReady={setReady} />
        {ready && <span aria-hidden="true" className="crop-outline"
          style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` }} />}
      </div>}
    </div>
    {ready === false && <p className="alert" role="alert">Не удалось отобразить исходный экран. <button onClick={() => {
      setReady(undefined)
      setAttempt(attempt + 1)
    }}>Повторить</button></p>}
    <div className="crop-controls">
      <label>Размер области<input type="range" min={5} max={100} value={Math.round(scale * 100)} disabled={!ready}
        onChange={event => {
          const { x, y } = center(rect)
          setRect(cropRect(source, x, y, Number(event.currentTarget.value) / 100))
        }} /></label>
      <output>{Math.round(rect.width * source.width)} × {Math.round(rect.height * source.height)} px</output>
    </div>
    <p id="crop-keys" className="caption">Стрелки перемещают рамку. Shift со стрелками увеличивает шаг.</p>
    <div className="actions crop-actions">
      <button onClick={onClose}>Отмена</button>
      <button className="primary" disabled={!ready} onClick={() => onApply(rect)}>Применить область</button>
    </div>
  </dialog>
}
