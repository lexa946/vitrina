import { FrameTextInput, frameTextFields, frameTextOverflow, frameTextValue, noFrameText, overflowFor, type FrameText } from '../editor/frame-text-fields'
import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { CabinetIcon } from '../cabinet/visual'
import * as session from '../editor/editor-session'
import { exportSize } from '../rendering/images'
import { FramePicture } from '../rendering/pictures'
import type { RenderTarget } from '../rendering/render'
import type { RenderWarning } from '../rendering/render-warning'
import { isSeriesComposition } from '../templates/template-registry'
import { two } from '../templates/templates'
import { resolveSeries } from '../templates/series-layout'
import './series-texts.css'

type RenderResult = { target: RenderTarget; warnings: RenderWarning[] }
const narrowScreen = () => matchMedia('(max-width: 760px)')
const subscribeNarrow = (listener: () => void) => {
  const media = narrowScreen()
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}
const isNarrow = () => narrowScreen().matches
export const useNarrowSeriesTexts = () => useSyncExternalStore(subscribeNarrow, isNarrow)
const fieldId = (id: string, field: FrameText) => `series-text-${id}-${field.key}`

export function SeriesTexts({ targets, active, select, back, status, disabled, undo, redo, name, narrow, requestedField }: {
  targets: RenderTarget[]; active: RenderTarget; select: (id: string) => void; back: () => void; status: ReactNode
  disabled: boolean; undo: boolean; redo: boolean; name: string; narrow: boolean
  requestedField?: { frameId: string; field: 'title' | 'sideText'; zone?: number }
}) {
  const [results, setResults] = useState<Record<string, RenderResult>>({})
  const [jump, setJump] = useState<{ input: string }>()
  const { project, sources } = active
  const template = project.template.id
  const layout = isSeriesComposition(template) ? resolveSeries(project, template) : undefined
  const rows = targets.map(target => {
    const output = layout?.frames[target.index]
    const fields = frameTextFields(target, output)
    const result = results[target.frame.id]
    const sameLayout = result && result.target.project.template === project.template &&
      result.target.project.series.v3?.count === project.series.v3?.count
    const checkedFields = sameLayout ? fields.filter(field => frameTextValue(result.target, field) === frameTextValue(target, field)) : []
    const overflows = checkedFields.flatMap(field => {
      const warning = result && overflowFor(result.warnings, field)
      return warning?.code === 'TEXT_CLIPPED' ? [{ field, bounds: warning.bounds }] : []
    })
    const sourceNames = [...new Set((output?.slots ?? []).map(slot =>
      slot.frame && sources?.get(slot.frame.sourceId)?.name).filter(Boolean))]
    const label = (target.source?.name ?? sourceNames.join(' / ')).replace(/\.[^. /]+(?=\s\/|$)/g, '')
    return { target, fields, overflows, label, checked: checkedFields.length === fields.length }
  })
  const selected = rows.find(row => row.target.frame.id === active.frame.id)!
  const warnings = rows.flatMap(row => row.overflows.map(({ field }) => ({ row, field })))
  const preview = <div className="series-text-stage" data-testid="series-text-preview">
    <div className="series-text-picture">
      <FramePicture key={active.frame.id} target={active} width={432} priority={5} retain />
      {selected.overflows.map(({ field, bounds }) => bounds && <span key={field.key} className="series-text-outline" aria-hidden="true"
        style={{ left: `${100 * bounds.x / exportSize.width}%`, top: `${100 * bounds.y / exportSize.height}%`,
          width: `${100 * bounds.width / exportSize.width}%`, height: `${100 * bounds.height / exportSize.height}%` }} />)}
    </div>
  </div>

  const requestedInput = requestedField ? fieldId(requestedField.frameId, {
    type: requestedField.field, label: '', key: String(requestedField.zone ?? requestedField.field),
  }) : undefined
  useLayoutEffect(() => {
    const id = jump?.input ?? requestedInput
    if (!id) return
    const input = document.getElementById(id)
    input?.focus({ preventScroll: true })
    input?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [jump, requestedInput])

  return <main className="shell series-texts" aria-labelledby="series-texts-heading">
    <div className="series-text-heading">
      <div><h1 id="series-texts-heading">Тексты серии</h1>
        <p className="series-text-caption">{name} · {targets.length} кадров в порядке экспорта</p>
        {narrow && <div className="series-text-mobile-status">{status}</div>}</div>
      {!narrow && <button className="series-text-back" type="button" onClick={back}>
        <CabinetIcon name="arrow-left" />К редактированию кадра {two(active.index + 1)}
      </button>}
    </div>
    <div className="series-text-layout">
      <section className="series-text-card" aria-label="Кадры и тексты">
        <div className="series-text-summary">
          <h2>Кадры и тексты</h2>
          <div className="series-text-history">
            <button type="button" className="icon-btn" aria-label="Отменить действие" disabled={disabled || !undo}
              onClick={() => void session.stepHistory('past')}>↶</button>
            <button type="button" className="icon-btn" aria-label="Повторить действие" disabled={disabled || !redo}
              onClick={() => void session.stepHistory('future')}>↷</button>
          </div>
          {warnings.length > 0 ? <ul aria-label="Предупреждения о переполнении">{warnings.map(({ row, field }) => {
            const { frame, index } = row.target
            const input = fieldId(frame.id, field)
            return <li key={input}><button type="button" className="series-text-warning-link" onClick={() => {
              select(frame.id)
              setJump({ input })
            }}>Кадр {two(index + 1)} · {frameTextOverflow(field)} <span aria-hidden="true">↓</span></button></li>
          })}</ul> : <p className="series-text-validation" role="status">{rows.every(row => row.checked)
            ? '✓ Все тексты помещаются' : 'Проверяем тексты…'}</p>}
        </div>
        <div className="series-text-rows">
          {rows.map(({ target, fields, overflows, label }) => {
            const { frame, index } = target
            const current = frame.id === active.frame.id
            const details = `series-text-fields-${frame.id}`
            return <article className={`series-text-row${current ? ' is-active' : ''}`} key={frame.id} aria-label={`Кадр ${two(index + 1)}`}>
              <button type="button" className="series-text-select" aria-label={`Кадр ${two(index + 1)}${label ? ` · ${label}` : ''}`}
                aria-controls={narrow ? details : undefined} aria-expanded={narrow ? current : undefined} aria-pressed={narrow ? undefined : current}
                onClick={() => select(frame.id)}>
                {two(index + 1)}<span className="series-text-row-label"> / {two(targets.length)}{label && ` · ${label}`}</span>
              </button>
              <div className="series-text-thumb">
                <FramePicture target={target} width={135} retain onRendered={(next, rendered) =>
                  setResults(previous => ({ ...previous, [frame.id]: { target: rendered, warnings: next } }))} />
              </div>
              <div className="series-text-details" id={details} hidden={narrow && !current}>
                {narrow && current && preview}
                <div className="series-text-fields">
                  {fields.length === 0 && <p>{noFrameText}</p>}
                  {fields.map(field => <FrameTextInput key={field.key} id={fieldId(frame.id, field)} target={target} field={field}
                    disabled={disabled} overflow={overflows.some(item => item.field === field)} onFocus={() => select(frame.id)} />)}
                </div>
              </div>
            </article>
          })}
        </div>
      </section>
      {!narrow && <aside className="series-text-card series-text-preview" aria-label="Предпросмотр кадра">
        <header><h2>Предпросмотр</h2><p>Кадр {two(active.index + 1)}{selected.label && ` · ${selected.label}`}</p></header>
        {preview}
        <footer><span>1080 × 1920 px</span><span>{selected.overflows.length ? 'Текст не помещается' : selected.fields.length === 0
          ? 'Нет текстовых полей' : selected.checked ? 'Текст помещается' : 'Проверяем тексты…'}</span></footer>
      </aside>}
    </div>
  </main>
}
