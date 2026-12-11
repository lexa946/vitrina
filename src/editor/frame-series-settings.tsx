import { useState } from 'react'
import { overrideGradient } from '../templates/color'
import { CropDialog } from './crop-dialog'
import * as session from './editor-session'
import { type Project } from '../model'
import type { RenderTarget } from '../rendering/render'
import { gradientStops, templateFor, two } from '../templates/templates'
import { templateDefinitions } from '../templates/template-registry'
import { FrameTextInput, frameTextFields, overflowFor } from './frame-text-fields'
import { OrderButtons, type FrameControls } from './frame-controls'
import { AppNameInput, ColorField, SettingsSection } from './settings-fields'
import type { RenderWarning } from '../rendering/render-warning'

const swatches = [
  ['Синий', '#2547ED'], ['Зелёный', '#215E50'], ['Персиковый', '#F79478'], ['Лиловый', '#8A63B7'], ['Тёмный', '#172820'],
]

export function FrameSeriesSettings({ project, target, importing, prototype, choose, move, warnings, onTexts }: FrameControls & {
  project: Project; target?: RenderTarget; importing: boolean; prototype: boolean; warnings: RenderWarning[]; onTexts: () => void
}) {
  const [dialog, setDialog] = useState<'crop'>()
  const { frame, index, source } = target ?? {}
  const count = project.frames.length
  const { id } = project.template
  const { appName, gradientOverride, textColor } = project.series
  const template = templateFor(id)
  const first = gradientOverride?.first ?? gradientStops(id).first
  const hasCrop = Boolean(frame?.detail && frame.detail.sourceId === source?.id)
  const applyColor = (color: string, grouped = true) => void session.command({
    type: 'gradient', value: overrideGradient(id, color),
  }, grouped ? 'color' : undefined)
  return <>
    {target && <SettingsSection title="Кадр" note={two(target.index + 1)}>
      {frameTextFields(target).map(field => <FrameTextInput key={field.key} target={target} field={field}
        disabled={importing} readOnly={prototype} overflow={Boolean(overflowFor(warnings, field))} />)}
      {!prototype && frame && source && templateDefinitions[id].cropCallout && <>
        <button disabled={importing} onClick={() => setDialog('crop')}>{hasCrop ? 'Изменить область увеличения' : 'Выбрать область увеличения'}</button>
        {hasCrop && <button className="plain" disabled={importing} onClick={() => void session.command({
          type: 'crop', id: frame.id, source, rect: null,
        })}>Убрать выноску</button>}
        {dialog === 'crop' && <CropDialog key={source.id} source={source} initial={hasCrop ? frame.detail?.rect : undefined}
          onClose={() => setDialog(undefined)} onApply={rect => {
            setDialog(undefined)
            void session.command({ type: 'crop', id: frame.id, source, rect })
          }} />}
      </>}
      {!prototype && frame && index !== undefined && <div className="card-actions">
        <OrderButtons frame={frame} index={index} length={count} move={move} disabled={importing} />
        <button className="plain" disabled={importing} onClick={() => void session.command({ type: 'remove', id: frame.id })}>Удалить кадр</button>
      </div>}
    </SettingsSection>}
    <SettingsSection title="Вся серия">
      <AppNameInput value={appName} disabled={importing} readOnly={prototype} />
      <button type="button" className="series-texts-settings" disabled={importing || !count} onClick={onTexts}>Тексты серии</button>
      <ColorField id="hex" label="Цвет серии" pickerLabel="Палитра цвета серии" value={first}
        modified={Boolean(gradientOverride)} disabled={prototype || importing} apply={applyColor}
        reset={() => void session.command({ type: 'gradient', value: null })}>
        <div className="swatches">
          {swatches.map(([label, color]) => <button key={color} type="button" className={first === color ? 'chosen' : ''}
            aria-label={label} style={{ backgroundColor: color }} disabled={prototype || importing} onClick={() => applyColor(color, false)} />)}
        </div>
      </ColorField>
      <ColorField id="text-color-hex" pickerId="text-color" pickerLabel="Палитра цвета текста" label="Цвет текста"
        value={textColor ?? template.title.color} modified={Boolean(textColor)} disabled={prototype || importing} resetLabel="Авто"
        apply={value => void session.command({ type: 'textColor', value }, 'textColor')}
        reset={() => void session.command({ type: 'textColor', value: null })} />
    </SettingsSection>
  </>
}
