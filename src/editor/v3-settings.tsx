import type { RenderTarget } from '../rendering/render'
import type { RenderWarning } from '../rendering/render-warning'
import { frameTextFields, FrameTextInput, noFrameText, overflowFor } from './frame-text-fields'
import { AppNameInput, ColorField, hasFitForTemplate, SettingsSection } from './settings-fields'
import { useState } from 'react'
import { EditorDialog, FitDialog } from './editor-dialogs'
import * as session from './editor-session'
import { maxFrames, paletteOverrides, type Source, type V3Settings } from '../model'
import type { V3TemplateId } from '../templates/template-registry'
import { two } from '../templates/templates'
import { assignSlot, paletteFor, resolveV3, slotNumbers, sourceSlots } from '../templates/v3-layout'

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

export function V3SettingsPanel({ id, sources, target, importing, choose, requestSlot, warnings }: {
  id: V3TemplateId; sources: ReadonlyMap<string, Source>; target: RenderTarget; warnings: RenderWarning[]
  importing: boolean; choose: (frame?: string, slot?: string) => void; requestSlot?: string
}) {
  const [fitting, setFitting] = useState<string>()
  const [replacing, setReplacing] = useState<string>()
  const [added, setAdded] = useState<string[]>([])
  const [shownName, setShownName] = useState<string>()
  const { project, index } = target
  const settings = project.series.v3 ?? { count: 4 }
  const { slots, frames, tags } = resolveV3(project, id)
  const output = frames[index]
  const fields = frameTextFields(target, output)
  const hasAppName = tags?.some(tag => frames.some(({ tile }) => tag.x >= tile.x && tag.x < tile.x + tile.width))
  const hasHeading = hasAppName || frames.some(frame => frame.texts.some(({ text }) => text.kind !== 'subtitle'))
  const hasSubtitle = frames.some(frame => frame.texts.some(({ text }) => text.kind === 'subtitle'))
  const defaults = paletteFor(id, settings.palette)
  const overrides = paletteOverrides(settings)
  const change = (patch: Partial<V3Settings>) => void session.command({ type: 'v3', value: { ...settings, ...patch } })
  const active = slots.find(slot => slot.key === fitting)
  const replacement = slots.find(slot => slot.key === replacing)
  const source = active?.frame && sources.get(active.frame.sourceId)
  const unused = project.frames.filter(frame => !slots.some(slot => slot.frame?.id === frame.id))
  const renderAssignment = (slot: typeof slots[number]) => {
    const shared = slot.tiles.length > 1
    const name = slot.frame && sources.get(slot.frame.sourceId)?.name
    const label = `${shared ? 'Кадры' : 'Кадр'} ${slotNumbers(slot)}`
    const input = `assignment-${slot.key}`
    return <div key={slot.key} className="v3-assignment">
      <div className="v3-assignment-heading"><label htmlFor={input}>{label}{shared && <span aria-hidden="true"> · Общий телефон</span>}</label>
        {added.includes(slot.key) && <small className="v3-badge new">Добавлена позиция</small>}
        {!name && <small className="v3-badge new">Не назначен</small>}</div>
      <div className={`assignment-select${name ? '' : ' missing'}`}>
        <select id={input} data-slot={slot.key} aria-label={label} aria-describedby={name ? `${input}-name` : undefined}
          value={slot.frame?.id ?? ''} disabled={importing} onChange={event => change({ slots: assignSlot(project, id, slot.key, event.target.value) })}>
          {!slot.frame && <option value="" disabled>Выбрать исходник</option>}
          {project.frames.map(frame => <option key={frame.id} value={frame.id}>{sources.get(frame.sourceId)?.name}</option>)}
        </select>
        <span className="assignment-label" aria-hidden="true">{name ? <FileName name={name} /> : 'Выбрать исходник'}<span>⌄</span></span>
        {name && <span className="file-full-name" id={`${input}-name`}>{name}</span>}
      </div>
      {name && name.length > 30 && <>
        <button type="button" className="plain full-name-toggle" aria-expanded={shownName === slot.key}
          onClick={() => setShownName(shownName === slot.key ? undefined : slot.key)}>Полное имя файла</button>
        {shownName === slot.key && <p className="full-name-value">{name}</p>}
      </>}
      <div className="v3-source-actions">
        <button disabled={importing} onClick={() => {
          if (slot.frame?.fit) setReplacing(slot.key)
          else choose(slot.frame?.id, slot.key)
        }}>Загрузить новый файл</button>
        {slot.frame && <button disabled={importing} onClick={() => setFitting(slot.key)}>
          Подогнать скриншот
        </button>}
        {shared && <p className="caption">Изменятся кадры {slotNumbers(slot)}</p>}
      </div>
      {slot.frame && hasFitForTemplate(slot.frame, id) && <button className="plain" disabled={importing} onClick={() => {
        const source = slot.frame && sources.get(slot.frame.sourceId)
        if (slot.frame && source) void session.command({ type: 'fit', id: slot.frame.id, source, template: id, value: null })
      }}>Вернуть оригинал</button>}
    </div>
  }
  return <>
    <SettingsSection title="Кадр" note={two(index + 1)}>
      {fields.map(field => <FrameTextInput key={field.key} target={target} field={field} disabled={importing}
        overflow={Boolean(overflowFor(warnings, field))} />)}
      {!fields.length && <p className="caption">{noFrameText}</p>}
    </SettingsSection>
    <SettingsSection title="Исходники" requestSlot={requestSlot}>
      {output.slots.length ? <>
        {output.slots.map(renderAssignment)}
        {unused.length > 0 && <div className="v3-outside"><strong>Вне серии</strong>
          <ul>{unused.map(frame => <li key={frame.id}>{sources.get(frame.sourceId)?.name}</li>)}</ul>
          <p>Файлы доступны для назначения.</p></div>}
        <button className="v3-mobile-add" disabled={importing || project.frames.length >= maxFrames} onClick={() => choose()}>Добавить файлы</button>
      </> : <p className="caption">Исходник для этого кадра не нужен.</p>}
    </SettingsSection>
    <SettingsSection title="Вся серия">
      <label>Кадров в серии<select value={settings.count} disabled={importing} onChange={event => {
        const count = Number(event.currentTarget.value)
        const next = { ...project, series: { ...project.series, v3: { ...settings, count } } }
        setAdded(sourceSlots(next, id).filter(slot => !slots.some(old => slotNumbers(old) === slotNumbers(slot))).map(slot => slot.key))
        change({ count })
      }}>
        {Array.from({ length: 8 }, (_, i) => <option key={i + 3} value={i + 3}>{i + 3}</option>)}
      </select></label>
      {hasAppName && <AppNameInput value={project.series.appName} disabled={importing} />}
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
    {replacement?.frame && <EditorDialog title="Заменить исходник?" className="replace-source-dialog" close={() => setReplacing(undefined)}>
      <p>Текущая подгонка сбросится. Новый файл использует {replacement.tiles.length > 1 ? 'кадры' : 'кадр'} {slotNumbers(replacement)}.</p>
      <div className="actions"><button onClick={() => setReplacing(undefined)}>Отмена</button>
        <button className="primary" onClick={() => { setReplacing(undefined); choose(replacement.frame!.id, replacement.key) }}>Выбрать файл</button></div>
    </EditorDialog>}
    {active?.frame && source && <FitDialog key={active.frame.id + source.id} project={project}
      frame={active.frame} source={source} v3={{ index, phone: active.phone, sources, tiles: active.tiles }}
      close={() => setFitting(undefined)} confirm={value => {
        setFitting(undefined)
        void session.command({ type: 'fit', id: active.frame!.id, source, template: id, value })
      }} />}
  </>
}
