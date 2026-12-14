import { useEffect, useRef, type ReactNode } from 'react'
import * as session from './editor-session'
import { outputCount, minFrames, maxFrames, type Frame, type Project, type PaletteVariant } from '../model'
import { paletteState, presetColors, projectColors } from '../templates/templates'
import { fanDefaults } from '../project-types'
import { presetNames } from '../templates/presets'
import { maxAppNameLength, textStorageLimit, limitText } from '../project-invariants'
import { isSeriesComposition, templateKey, type TemplateId } from '../templates/template-registry'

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

export function SeriesCount({ project, disabled }: { project: Project; disabled: boolean }) {
  const count = outputCount(project)
  const change = (value: number) => void session.command({ type: 'frameCount', value })
  return <div className="series-row">
    <label htmlFor="series-count">Кадров в серии</label>
    <div className="series-count">
      <button type="button" aria-label="Уменьшить количество кадров" disabled={disabled || count <= minFrames}
        onClick={() => change(count - 1)}>−</button>
      <output id="series-count">{count}</output>
      <button type="button" aria-label="Увеличить количество кадров" disabled={disabled || count >= maxFrames}
        onClick={() => change(Math.max(minFrames, count + 1))}>+</button>
    </div>
  </div>
}

export function AppNameInput({ value, disabled, readOnly }: { value: string; disabled: boolean; readOnly?: boolean }) {
  return <label className="series-row">Имя приложения<input value={value} maxLength={textStorageLimit(maxAppNameLength)} disabled={disabled} readOnly={readOnly}
    onBlur={() => { if (!readOnly) void session.save() }}
    onChange={event => void session.command({ type: 'appName', value: limitText(event.currentTarget.value, maxAppNameLength) }, 'appName')} /></label>
}

function paletteSample(colors: Record<string, string>) {
  const { backgroundStart, backgroundEnd, heading, accent = colors.violet ?? colors.orange ?? heading } = colors
  return `linear-gradient(135deg, ${backgroundStart}, ${backgroundEnd} 55%, ${accent} 55%, ${accent} 74%, ${heading} 74%)`
}

function customSample(colors: Record<string, string>) {
  const values = [...new Set(Object.values(colors))]
  return `linear-gradient(135deg, ${values.map((color, index) =>
    `${color} ${100 * index / values.length}% ${100 * (index + 1) / values.length}%`).join(', ')})`
}

type PaletteField = { id: string; value: string; apply: (color: string) => void }

export function SeriesPalette({ project, disabled, labels }: {
  project: Project; disabled: boolean; labels: Record<string, string>
}) {
  const { id } = project.template
  const state = paletteState(id, project.series)
  const colors = projectColors(id, project.series)
  const variants = (Object.keys(presetNames) as PaletteVariant[])
    .filter(variant => variant !== 'alternative' || isSeriesComposition(id))
  const field = (role: string): PaletteField => ({
    id: role === 'heading' ? 'text-color' : 'palette-' + role,
    value: colors[role],
    apply: value => {
      if (value === colors[role].toUpperCase()) return
      const custom = { ...colors, [role]: value }
      void session.command({ type: 'palette', value: { ...state, selected: 'custom', custom } }, 'palette:' + role)
    },
  })
  const extras = Object.keys(labels).filter(role => colors[role])
  return <div className="series-palette">
    <strong>Цветовая палитра</strong>
    <div className="swatches" role="group" aria-label="Цветовая палитра">
      {variants.map(selected => <button key={selected} type="button" disabled={disabled}
        title={presetNames[selected]} aria-label={presetNames[selected]} aria-pressed={state.selected === selected}
        style={{ background: paletteSample(presetColors(id, selected)) }}
        onClick={() => void session.command({ type: 'palette', value: { ...state, selected } })} />)}
      <button type="button" className="custom-palette" title="Моя палитра" aria-label="Моя палитра"
        aria-pressed={state.selected === 'custom'} disabled={disabled}
        style={{ background: state.custom ? customSample(state.custom) : 'white' }}
        onClick={() => void session.command({ type: 'palette', value: { ...state, selected: 'custom', custom: state.custom ?? colors } })}>
        {!state.custom && '+'}
      </button>
    </div>
    <div className="palette-row gradient-row" role="group" aria-label="Фон">
      Фон
      <GradientStop field={field('backgroundStart')} label="Начало фона" disabled={disabled} />
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M2 12h19m-7-7 7 7-7 7" />
      </svg>
      <GradientStop field={field('backgroundEnd')} label="Конец фона" disabled={disabled} />
    </div>
    <ColorRow label="Текст" field={field('heading')} disabled={disabled} />
    {extras.length > 0 && <>
      <strong>Дополнительные цвета</strong>
      <div>{extras.map(role => <ColorRow key={role} label={labels[role]} field={field(role)} disabled={disabled} />)}</div>
      {id === 'frameless' && (['dotGap', 'decorOpacity'] as const).map(key => {
        const value = state[key] ?? fanDefaults[key]
        const label = key === 'dotGap' ? 'Отступ точек' : 'Видимость декора'
        return <label key={key}>{label} · {value}{key === 'dotGap' ? ' px' : '%'}
          <input type="range" style={{ width: '100%' }} aria-label={label} disabled={disabled}
            min={0} max={key === 'dotGap' ? 40 : 100} value={value}
            onChange={event => void session.command({ type: 'palette',
              value: { ...state, [key]: event.currentTarget.valueAsNumber } }, 'palette:' + key)} />
        </label>
      })}
    </>}
  </div>
}

type ColorProps = { field: PaletteField; label: string; disabled: boolean }

function ColorRow({ field, label, disabled }: ColorProps) {
  const name = label === 'Текст' ? 'Цвет текста' : label
  return <div className="palette-row color-choice color-heading">
    <label className="palette-toggle">
      {label}<span style={{ background: field.value }} />
      <ColorInput field={field} label={name} disabled={disabled} />
    </label>
  </div>
}

function ColorInput({ field, label, disabled }: ColorProps) {
  return <input id={field.id} type="color" aria-label={label} value={field.value} disabled={disabled}
    onInput={event => field.apply(event.currentTarget.value.toUpperCase())} onBlur={() => void session.save()} />
}

function GradientStop({ field, label, disabled }: ColorProps) {
  return <div className="gradient-stop">
    <label title={label} style={{ background: field.value }}>
      <ColorInput field={field} label={label} disabled={disabled} />
    </label>
  </div>
}
