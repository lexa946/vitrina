import { useEffect, useRef, useState } from 'react'
import type { Source } from '../model'
import { SourcePicture } from '../rendering/pictures'
import { FileName } from './composition-settings'

export function SourceRow({ source, frameId, chosen, position, select, edit }: {
  source: Source; frameId: string; chosen: boolean; position: string; select: () => void; edit: () => void
}) {
  const name = useRef<HTMLSpanElement>(null)
  const timer = useRef<number>(0)
  const [tooltip, setTooltip] = useState(false)
  const closeTooltip = () => {
    window.clearTimeout(timer.current)
    setTooltip(false)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [source.name])

  return <div className={`source-row ${chosen ? 'chosen' : ''}`}
    onPointerEnter={event => {
      if (event.pointerType === 'touch') return
      timer.current = window.setTimeout(() => {
        const label = name.current?.querySelector<HTMLElement>('.source-row-name, .file-name > span:first-child')
        setTooltip(Boolean(label && label.scrollWidth > label.clientWidth))
      }, 1500)
    }}
    onPointerLeave={closeTooltip} onPointerCancel={closeTooltip}
    onKeyDown={event => { if (event.key === 'Escape') closeTooltip() }}>
    <button type="button" className="source-row-select" onClick={select}>
      <SourcePicture source={source} />
      <span ref={name} className="source-row-label"><FileName name={source.name} nativeTitle={false} /><code>{position}</code></span>
    </button>
    <button type="button" className="source-row-edit" data-edit-frame={frameId} onClick={edit} aria-label={`Редактировать скриншот ${source.name}`} title="Редактировать скриншот">✎</button>
    {tooltip && <span className="source-name-tooltip" aria-hidden="true">{source.name}</span>}
  </div>
}
