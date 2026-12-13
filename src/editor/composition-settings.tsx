import type { RenderTarget } from '../rendering/render'
import type { RenderWarning } from '../rendering/render-warning'
import { frameTextFields, FrameTextInput, noFrameText, overflowFor } from './frame-text-fields'
import { AppNameInput, SeriesPalette, SettingsSection } from './settings-fields'
import * as session from './editor-session'
import { minFrames, maxFrames, type SeriesCompositionSettings } from '../model'
import type { SeriesTemplateId } from '../templates/template-registry'
import { two } from '../templates/templates'
import { decorLabels, resolveSeries, textColorRole } from '../templates/series-layout'

export function FileName({ name, nativeTitle = true }: { name: string; nativeTitle?: boolean }) {
  const extension = name.lastIndexOf('.')
  const split = name.length > 18 ? Math.min(name.length - 13, extension > 0 ? extension : name.length) :
    extension > 0 ? extension : name.length
  return <span className="file-name" title={nativeTitle ? name : undefined}><span>{name.slice(0, split)}</span><span>{name.slice(split)}</span></span>
}

export function CompositionSettingsPanel({ id, target, importing, warnings, templateAction, onTexts }: {
  id: SeriesTemplateId; target: RenderTarget; warnings: RenderWarning[]
  importing: boolean; templateAction: React.ReactNode; onTexts: () => void
}) {
  const { project, index } = target
  const settings = project.series.v3 ?? { count: 4 }
  const { frames } = resolveSeries(project, id)
  const output = frames[index]
  const fields = frameTextFields(target, output)
  const textRoles = new Set(frames.flatMap(frame => frame.texts.map(({ text }) => textColorRole(text))))
  const labels = {
    ...(textRoles.has('secondaryHeading') && { secondaryHeading: 'Второй цвет текста' }),
    ...(textRoles.has('subtitle') && { subtitle: 'Подпись' }),
    appLabel: 'Название приложения', ...decorLabels[id],
  }
  const change = (patch: Partial<SeriesCompositionSettings>) => void session.command({ type: 'v3', value: { ...settings, ...patch } })
  return <>
    <SettingsSection title="Кадр" note={two(index + 1)}>
      {fields.map(field => <FrameTextInput key={field.key} target={target} field={field} disabled={importing}
        overflow={Boolean(overflowFor(warnings, field))} />)}
      {!fields.length && <p className="caption">{noFrameText}</p>}
    </SettingsSection>
    <SettingsSection title="Вся серия">
      {templateAction}
      <div className="series-row">
        <label htmlFor="series-count">Кадров в серии</label>
        <div className="series-count">
          <button type="button" aria-label="Уменьшить количество кадров" disabled={importing || settings.count <= minFrames}
            onClick={() => change({ count: settings.count - 1 })}>−</button>
          <output id="series-count">{settings.count}</output>
          <button type="button" aria-label="Увеличить количество кадров" disabled={importing || settings.count >= maxFrames}
            onClick={() => change({ count: settings.count + 1 })}>+</button>
        </div>
      </div>
      <AppNameInput value={project.series.appName} disabled={importing} />
      <button type="button" className="series-texts-settings" disabled={importing || !project.frames.length} onClick={onTexts}>Тексты серии</button>
      <SeriesPalette project={project} disabled={importing} labels={labels} />
    </SettingsSection>
  </>
}
