import { useState } from 'react'
import { CropDialog } from './crop-dialog'
import * as session from './editor-session'
import { type Project } from '../model'
import type { RenderTarget } from '../rendering/render'
import { two } from '../templates/templates'
import { templateDefinitions } from '../templates/template-registry'
import { FrameTextInput, frameTextFields, overflowFor } from './frame-text-fields'
import { AppNameInput, SeriesCount, SeriesPalette, SettingsSection } from './settings-fields'
import type { RenderWarning } from '../rendering/render-warning'

const frameLabels = { appLabel: 'Название приложения', index: 'Номер кадра', accent: 'Круг', sideText: 'Подпись', line: 'Линия подписи' }

export function FrameSeriesSettings({ project, target, importing, warnings, templateAction, onTexts }: {
  project: Project; target?: RenderTarget; importing: boolean; warnings: RenderWarning[]; templateAction: React.ReactNode; onTexts: () => void
}) {
  const [dialog, setDialog] = useState<'crop'>()
  const { frame, source } = target ?? {}
  const count = project.frames.length
  const { id } = project.template
  const { appName } = project.series
  const hasCrop = Boolean(frame?.detail && frame.detail.sourceId === source?.id)
  return <>
    {target && <SettingsSection title="Кадр" note={two(target.index + 1)}>
      {frameTextFields(target).map(field => <FrameTextInput key={field.key} target={target} field={field}
        disabled={importing} overflow={Boolean(overflowFor(warnings, field))} />)}
      {frame && source && templateDefinitions[id].cropCallout && <>
        <button disabled={importing} onClick={() => setDialog('crop')}>{hasCrop ? 'Изменить область увеличения' : 'Выбрать область увеличения'}</button>
        {hasCrop && <button type="button" className="remove-callout" disabled={importing} onClick={() => void session.command({
          type: 'crop', id: frame.id, source, rect: null,
        })}><span aria-hidden="true">×</span>Убрать выноску</button>}
        {dialog === 'crop' && <CropDialog key={source.id} source={source} initial={hasCrop ? frame.detail?.rect : undefined}
          onClose={() => setDialog(undefined)} onApply={rect => {
            setDialog(undefined)
            void session.command({ type: 'crop', id: frame.id, source, rect })
          }} />}
      </>}
    </SettingsSection>}
    <SettingsSection title="Вся серия">
      {templateAction}
      <SeriesCount project={project} disabled={importing} />
      <AppNameInput value={appName} disabled={importing} />
      <button type="button" className="series-texts-settings" disabled={importing || !count} onClick={onTexts}>Тексты серии</button>
      <SeriesPalette project={project} disabled={importing}
        labels={id === 'frameless' ? { ...frameLabels, accent: 'Линии', secondaryAccent: 'Точки' }
          : id === 'title-bottom' ? { ...frameLabels, accent: 'Лента', secondaryAccent: 'Подложка заголовка' }
          : id === 'detail' ? { ...frameLabels, accent: 'Сияние', violet: 'Перелив', secondaryAccent: 'Увеличенная карточка' }
          : id === 'offset' ? { ...frameLabels, accent: 'Квадрат' } : frameLabels} />
    </SettingsSection>
  </>
}
