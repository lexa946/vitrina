import { useRef } from 'react'
import * as session from './editor-session'
import type { Frame } from '../model'
import { two } from '../templates/templates'
import type { ImportTarget } from './import-batch'

export type FrameControls = {
  choose: (target?: ImportTarget, retryId?: string) => void
  move: (id: string, index: number) => void
}

export function RejectedFiles({ entries, choose }: { entries: session.Rejected[]; choose: FrameControls['choose'] }) {
  return <ul className="rejected">{entries.map(item => <li key={item.id}>
    <strong>{item.name}</strong><p role="alert">{item.reason}</p>
    <div className="actions"><button onClick={() => choose(item.target, item.id)}>Заменить {item.name}</button>
      <button onClick={() => session.discardRejected(item.id)}>Убрать</button></div>
  </li>)}</ul>
}

export function OrderButtons({ frame, index, length, move, disabled }: {
  frame: Frame; index: number; length: number; move: FrameControls['move']; disabled: boolean
}) {
  return <div className="order-buttons">
    <button className="icon-btn" aria-label={`Кадр ${two(index + 1)} раньше`} disabled={disabled || index === 0} onClick={() => move(frame.id, index - 1)}>←</button>
    <button className="icon-btn" aria-label={`Кадр ${two(index + 1)} позже`} disabled={disabled || index === length - 1} onClick={() => move(frame.id, index + 1)}>→</button>
  </div>
}

export function useSorting(move: FrameControls['move']) {
  const source = useRef<string | null>(null)
  return {
    handle: (id: string) => ({
      draggable: true,
      onDragStart(event: React.DragEvent) {
        source.current = id
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', '')
      },
      onDragEnd() { source.current = null },
    }),
    target: (index: number) => ({
      onDragOver(event: React.DragEvent) { if (source.current) event.preventDefault() },
      onDrop(event: React.DragEvent) {
        if (!source.current) return
        event.preventDefault()
        move(source.current, index)
        source.current = null
      },
    }),
  }
}
