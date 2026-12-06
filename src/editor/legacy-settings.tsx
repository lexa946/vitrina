import { useState } from 'react'
import { overrideGradient } from '../templates/color'
import { CropDialog } from './crop-dialog'
import { FitDialog } from './editor-dialogs'
import * as session from './editor-session'
import { maxFrames, type Project } from '../model'
import type { RenderTarget } from '../rendering/render'
import { editorV2Write, gradientStops, templateFor, two } from '../templates/templates'
import { FrameTextInput, frameTextFields, overflowFor } from './frame-text-fields'
import { OrderButtons, type FrameControls } from './frame-controls'
import { AppNameInput, ColorField, hasFitForTemplate, SettingsSection } from './settings-fields'
import type { RenderWarning } from '../rendering/render-warning'

const swatches = [
  ['Синий', '#2547ED'], ['Зелёный', '#215E50'], ['Персиковый', '#F79478'], ['Лиловый', '#8A63B7'], ['Тёмный', '#172820'],
]

export function LegacySettings({ project, target, importing, prototype, choose, move, warnings }: FrameControls & {
  project: Project; target?: RenderTarget; importing: boolean; prototype: boolean; warnings: RenderWarning[]
}) {
  const [dialog, setDialog] = useState<'fit' | 'crop'>()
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
      {!prototype && frame && source && 'callout' in template && template.callout && <>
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
    <SettingsSection title="Исходники">
      {frame && source && <span className="source-name" title={source.name}>{source.name}</span>}
      {!prototype && <>
        {frame && <div className="v3-source-actions">
          <button disabled={importing} onClick={() => choose({ kind: 'replace', frameId: frame.id })}>Загрузить новый файл</button>
          {source && editorV2Write && <button disabled={importing} onClick={() => setDialog('fit')}>Подогнать скриншот</button>}
        </div>}
        {frame && hasFitForTemplate(frame, id) && source && editorV2Write && <button className="plain" disabled={importing}
          onClick={() => void session.command({ type: 'fit', id: frame.id, source, template: id, value: null })}>Вернуть оригинал</button>}
        <button className="v3-mobile-add" disabled={importing || count >= maxFrames} onClick={() => choose()}>Добавить файлы</button>
      </>}
      {dialog === 'fit' && frame && source && <FitDialog key={frame.id + source.id} project={project} frame={frame} source={source}
        close={() => setDialog(undefined)} confirm={value => {
          setDialog(undefined)
          void session.command({ type: 'fit', id: frame.id, source, template: id, value })
        }} />}
    </SettingsSection>
    <SettingsSection title="Вся серия">
      <div className="fixed-frame-count"><strong>Кадров в серии · {count}</strong>
        <p className="caption">Чтобы изменить количество, добавьте исходник или удалите кадр.</p></div>
      <AppNameInput value={appName} disabled={importing} readOnly={prototype} />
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
