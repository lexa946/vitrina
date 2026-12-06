import { useEffect, useRef, useState } from 'react'
import type { Source } from '../model'
import { SourcePicture } from '../rendering/pictures'
import { FileName } from './v3-settings'

export function SourceRow({ source, chosen, v3, cabinet, position, select }: {
  source: Source; chosen: boolean; v3: boolean; cabinet: boolean; position: string; select: () => void
}) {
  const name = useRef<HTMLSpanElement>(null)
  const timer = useRef<number>(0)
  const [tooltip, setTooltip] = useState(false)
  const closeTooltip = () => {
    window.clearTimeout(timer.current)
    setTooltip(false)
  }
  useEffect(() => () => window.clearTimeout(timer.current), [source.name])

  return <button type="button" className={`source-row ${chosen ? 'chosen' : ''}`}
    onClick={select}
    onPointerEnter={event => {
      if (event.pointerType === 'touch') return
      timer.current = window.setTimeout(() => {
        const label = name.current?.querySelector<HTMLElement>('.source-row-name, .file-name > span:first-child')
        setTooltip(Boolean(label && label.scrollWidth > label.clientWidth))
      }, 1500)
    }}
    onPointerLeave={closeTooltip} onPointerCancel={closeTooltip}
    onKeyDown={event => { if (event.key === 'Escape') closeTooltip() }}>
    <SourcePicture source={source} />
    <span ref={name} className={`source-row-label${cabinet && !v3 ? ' cabinet-source-text' : ''}`}>
      {v3 ? <FileName name={source.name} nativeTitle={false} /> : cabinet ? <>
        <strong>{source.name.replace(/\.[^.]+$/, '')}</strong>
        <code className="source-row-name">{source.name}</code>
      </> : <strong className="source-row-name">{source.name}</strong>}
    </span>
    <code>{position}</code>
    {tooltip && <span className="source-name-tooltip" aria-hidden="true">{source.name}</span>}
  </button>
}
