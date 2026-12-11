import type { RenderTarget } from '../rendering/render'
import type { RenderWarning } from '../rendering/render-warning'
import { frameTextFields, FrameTextInput, noFrameText, overflowFor } from './frame-text-fields'
import { AppNameInput, ColorField, SettingsSection } from './settings-fields'
import * as session from './editor-session'
import type { SeriesCompositionSettings } from '../model'
import { paletteOverrides } from '../series-composition'
import type { SeriesTemplateId } from '../templates/template-registry'
import { two } from '../templates/templates'
import { paletteFor, resolveSeries } from '../templates/series-layout'

const colorNames: Record<string, string> = {
  backgroundStart: 'Начало фона', backgroundEnd: 'Конец фона', heading: 'Цвет заголовка', subtitle: 'Цвет подписи',
  accent: 'Акцент', secondaryAccent: 'Дополнительный акцент', violet: 'Фиолетовый акцент',
  orange: 'Оранжевый акцент', yellow: 'Жёлтый акцент', blue: 'Синий акцент', line: 'Линии', glow: 'Свечение',
}

export function FileName({ name, nativeTitle = true }: { name: string; nativeTitle?: boolean }) {
  const extension = name.lastIndexOf('.')
  const split = name.length > 18 ? Math.min(name.length - 13, extension > 0 ? extension : name.length) :
    extension > 0 ? extension : name.length
  return <span className="file-name" title={nativeTitle ? name : undefined}><span>{name.slice(0, split)}</span><span>{name.slice(split)}</span></span>
}

export function CompositionSettingsPanel({ id, target, importing, warnings, onTexts }: {
  id: SeriesTemplateId; target: RenderTarget; warnings: RenderWarning[]
  importing: boolean; onTexts: () => void
}) {
  const { project, index } = target
  const settings = project.series.v3 ?? { count: 4 }
  const { frames, tags } = resolveSeries(project, id)
  const output = frames[index]
  const fields = frameTextFields(target, output)
  const hasAppName = tags?.some(tag => frames.some(({ tile }) => tag.x >= tile.x && tag.x < tile.x + tile.width))
  const hasHeading = hasAppName || frames.some(frame => frame.texts.some(({ text }) => text.kind !== 'subtitle'))
  const hasSubtitle = frames.some(frame => frame.texts.some(({ text }) => text.kind === 'subtitle'))
  const defaults = paletteFor(id, settings.palette)
  const overrides = paletteOverrides(settings)
  const change = (patch: Partial<SeriesCompositionSettings>) => void session.command({ type: 'v3', value: { ...settings, ...patch } })
  return <>
    <SettingsSection title="Кадр" note={two(index + 1)}>
      {fields.map(field => <FrameTextInput key={field.key} target={target} field={field} disabled={importing}
        overflow={Boolean(overflowFor(warnings, field))} />)}
      {!fields.length && <p className="caption">{noFrameText}</p>}
    </SettingsSection>
    <SettingsSection title="Вся серия">
      <label>Кадров в серии<select value={settings.count} disabled={importing} onChange={event => {
        const count = Number(event.currentTarget.value)
        change({ count })
      }}>
        {Array.from({ length: 8 }, (_, i) => <option key={i + 3} value={i + 3}>{i + 3}</option>)}
      </select></label>
      <AppNameInput value={project.series.appName} disabled={importing} />
      <button type="button" className="series-texts-settings" disabled={importing || !project.frames.length} onClick={onTexts}>Тексты серии</button>
      <label>Цветовая палитра<select value={settings.palette ?? 'primary'} disabled={importing} onChange={event =>
        void session.command({ type: 'v3Palette', value: event.currentTarget.value === 'alternative' ? 'alternative' : 'primary' })}>
        <option value="primary">Основная</option><option value="alternative">Альтернативная</option>
      </select></label>
      <div className="v3-colors">{Object.entries(defaults).map(([role, standard]) => {
        if ((role === 'heading' && !hasHeading) || (role === 'subtitle' && !hasSubtitle)) return null
        return <ColorField key={`${settings.palette ?? 'primary'}:${role}`} id={`v3-hex-${role}`} label={colorNames[role] ?? role}
          value={overrides[role] ?? standard} modified={Boolean(overrides[role])} disabled={importing}
          apply={value => void session.command({ type: 'v3Color', role, value: value === standard.toUpperCase() ? null : value }, `v3-color:${role}`)}
          reset={() => void session.command({ type: 'v3Color', role, value: null })} />
      })}</div>
    </SettingsSection>
  </>
}
