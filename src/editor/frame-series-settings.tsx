import { useState } from 'react'
import { CropDialog } from './crop-dialog'
import * as session from './editor-session'
import { type Project } from '../model'
import type { RenderTarget } from '../rendering/render'
import { two } from '../templates/templates'
import { templateDefinitions } from '../templates/template-registry'
import { FrameTextInput, frameTextFields, overflowFor } from './frame-text-fields'
import { OrderButtons, type FrameControls } from './frame-controls'
import { AppNameInput, SeriesPalette, SettingsSection } from './settings-fields'
import type { RenderWarning } from '../rendering/render-warning'

const frameLabels = { appLabel: 'Название приложения', index: 'Номер кадра', sideText: 'Подпись', line: 'Линия подписи' }

export function FrameSeriesSettings({ project, target, importing, prototype, choose, move, warnings, templateAction, onTexts }: FrameControls & {
  project: Project; target?: RenderTarget; importing: boolean; prototype: boolean; warnings: RenderWarning[]; templateAction: React.ReactNode; onTexts: () => void
}) {
  const [dialog, setDialog] = useState<'crop'>()
  const { frame, index, source } = target ?? {}
  const count = project.frames.length
  const { id } = project.template
  const { appName } = project.series
  const hasCrop = Boolean(frame?.detail && frame.detail.sourceId === source?.id)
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
      {templateAction}
      <AppNameInput value={appName} disabled={importing} readOnly={prototype} />
      <button type="button" className="series-texts-settings" disabled={importing || !count} onClick={onTexts}>Тексты серии</button>
      <SeriesPalette project={project} disabled={prototype || importing} labels={frameLabels} />
    </SettingsSection>
  </>
}
