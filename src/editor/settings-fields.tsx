import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as session from './editor-session'
import type { Frame } from '../model'
import { maxAppNameLength, validHexColor } from '../project-invariants'
import { templateKey, type TemplateId } from '../templates/template-registry'

export const hasFitForTemplate = (frame: Frame, id: TemplateId) =>
  Boolean(frame.fit?.rect || frame.fit?.placements?.[templateKey(id)])

export function SettingsSection({ title, note, children, requestSlot }: {
  title: string; note?: ReactNode; children: ReactNode; requestSlot?: string
}) {
  const details = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (requestSlot === undefined || !details.current) return
    details.current.open = true
    const input = details.current.querySelector<HTMLSelectElement>(`[data-slot="${requestSlot}"]`)
    input?.focus({ preventScroll: true })
    input?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [requestSlot])
  return <details ref={details} open>
    <summary>{title}{note && <small>{note}</small>}</summary>
    <div className="v3-group">{children}</div>
  </details>
}

export function AppNameInput({ value, disabled, readOnly }: { value: string; disabled: boolean; readOnly?: boolean }) {
  return <label>Имя приложения<input value={value} maxLength={maxAppNameLength} disabled={disabled} readOnly={readOnly}
    onBlur={() => { if (!readOnly) void session.save() }}
    onChange={event => void session.command({ type: 'appName', value: event.currentTarget.value }, 'appName')} /></label>
}

export function ColorField({ id, pickerId, label, pickerLabel, value, modified, disabled, resetLabel, apply, reset, children }: {
  id: string; pickerId?: string; label: string; pickerLabel?: string; value: string; modified: boolean; disabled: boolean
  resetLabel?: string; apply: (hex: string) => void; reset: () => void; children?: ReactNode
}) {
  const [hex, setHex] = useState(value.toUpperCase())
  useEffect(() => setHex(value.toUpperCase()), [value])
  const valid = validHexColor(hex)
  const setColor = (input: string) => {
    const next = input.toUpperCase()
    setHex(next)
    if (validHexColor(next)) apply(next)
  }
  const finish = () => { setHex(value.toUpperCase()); void session.save() }
  return <div className="v3-color">
    <label htmlFor={id}>{label}</label>
    {children}
    <div className="v3-color-sample">
      <input id={pickerId} type="color" aria-label={pickerLabel ?? `Палитра · ${label}`} value={value} disabled={disabled}
        onInput={event => setColor(event.currentTarget.value)} onBlur={finish} />
      <input id={id} className="hex" value={hex} maxLength={7} spellCheck={false} disabled={disabled}
        aria-invalid={!valid || undefined} aria-describedby={valid ? undefined : `${id}-error`}
        onChange={event => setColor(event.currentTarget.value)} onBlur={finish} />
    </div>
    {!valid && <small id={`${id}-error`} className="series-text-field-warning">Введите HEX в формате #RRGGBB</small>}
    {modified && <button type="button" className="plain v3-color-reset" aria-label={resetLabel ?? `Сбросить цвет · ${label}`}
      disabled={disabled} onClick={reset}>{resetLabel ?? 'Сбросить цвет'}</button>}
  </div>
}
