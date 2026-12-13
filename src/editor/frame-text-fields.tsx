import { useId } from 'react'
import { CabinetIcon } from '../cabinet/visual'
import * as session from './editor-session'
import { maxFrameTextLength, textStorageLimit, limitText } from '../project-invariants'
import type { RenderTarget } from '../rendering/render'
import type { RenderWarning } from '../rendering/render-warning'
import { isSeriesComposition, templateDefinitions } from '../templates/template-registry'
import { resolveSeries } from '../templates/series-layout'

export type FrameText = { type: 'title' | 'sideText'; label: string; key: string; zone?: number }
const title: FrameText = { type: 'title', label: 'Заголовок кадра', key: 'title' }
const sideText: FrameText = { type: 'sideText', label: 'Боковая подпись', key: 'sideText' }

export const noFrameText = 'В этом кадре нет текстовых полей'

export function frameTextFields({ project, index }: RenderTarget, output?: ReturnType<typeof resolveSeries>['frames'][number]): FrameText[] {
  const { id } = project.template
  if (!isSeriesComposition(id)) {
    return templateDefinitions[id].sideText ? [title, sideText] : [title]
  }
  const fields: FrameText[] = (output ?? resolveSeries(project, id).frames[index]).texts.map(({ text, index: zone }) => ({
    ...title, ...(text.kind === 'subtitle' && { type: 'sideText', label: 'Подпись кадра' }), key: String(zone), zone,
  }))
  return fields.map(field => {
    const matches = fields.filter(other => other.type === field.type)
    return matches.length === 1 ? field : { ...field, label: `${field.label} ${matches.indexOf(field) + 1}` }
  })
}

export const frameTextValue = ({ project, frame }: RenderTarget, field: FrameText) =>
  (field.zone === undefined ? frame[field.type] : project.series.v3?.texts?.[field.zone]) ?? ''

export const frameTextOverflow = (field: FrameText) => `${field.label} не помещается`

export const overflowFor = (warnings: RenderWarning[], field: FrameText) =>
  warnings.find(warning => warning.code === 'TEXT_CLIPPED' && warning.params.field === field.type && warning.params.zone === field.zone)

export function FrameTextInput({ target, field, id, overflow, disabled, readOnly, onFocus }: {
  target: RenderTarget; field: FrameText; id?: string; overflow?: boolean; disabled: boolean; readOnly?: boolean; onFocus?: () => void
}) {
  const generated = useId()
  const input = id ?? generated
  return <div className="series-text-field editor-text-field">
    <label htmlFor={input}>{field.label}</label>
    <textarea id={input} value={frameTextValue(target, field)} maxLength={textStorageLimit(maxFrameTextLength)} rows={2}
      disabled={disabled} readOnly={readOnly} aria-invalid={overflow || undefined}
      aria-describedby={overflow ? `${input}-warning` : undefined}
      onFocus={onFocus} onBlur={() => { if (!readOnly) void session.save() }}
      onChange={event => {
        const value = limitText(event.currentTarget.value, maxFrameTextLength)
        void (field.zone === undefined ? session.changeFrameText(target.frame.id, field.type, value) : session.changeZoneText(field.zone, value))
      }} />
    {overflow && <span id={`${input}-warning`} className="series-text-field-warning"><CabinetIcon name="warning" />{frameTextOverflow(field)}</span>}
  </div>
}
