import { useEffect, useMemo, useRef, useState } from 'react'
import { messageFor } from '../error-message'
import { prepareImport } from '../editor/import-batch'
import { outputFrames } from './output-frames'
import { isSeriesComposition } from './template-registry'
import { apply, newProject, maxFrames, type Project, type Source, type TemplateId, type SeriesCompositionSettings } from '../model'
import { FramePicture, SourcePicture } from '../rendering/pictures'
import { assignSlot, sourceSlots } from './series-layout'
import { two } from './templates'
import { work } from '../rendering/worker-client'

export function useTemplateTry() {
  const [files, setFiles] = useState<Source[]>([])
  const [rejected, setRejected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<TemplateId>('clean')
  const [settings, setSettings] = useState<Partial<Record<TemplateId, SeriesCompositionSettings>>>({})
  const request = useRef<AbortController | null>(null)
  const reset = () => {
    request.current?.abort()
    if (files.length || request.current) void work('release', null, undefined, 8).catch(() => {})
    request.current = null
    setFiles([])
    setRejected([])
    setBusy(false)
    setSelected('clean')
    setSettings({})
  }
  useEffect(() => () => request.current?.abort(), [])
  async function importFiles(input: File[], replace: boolean) {
    if (!input.length) return
    request.current?.abort()
    const operation = request.current = new AbortController()
    const capacity = maxFrames - (replace ? 0 : files.length)
    setBusy(true)
    try {
      const batch = await prepareImport(input, crypto.randomUUID(), capacity, operation.signal, messageFor)
      if (!batch || operation.signal.aborted) return
      const { accepted, rejected } = batch
      const errors = rejected.map(({ name, reason }) => `${name} · ${reason}`)
      if (accepted.length && (!replace || !errors.length)) {
        setFiles(replace ? accepted : [...files, ...accepted])
        if (replace) setSettings({})
      }
      setRejected(errors)
    } finally { if (!operation.signal.aborted) setBusy(false) }
  }
  const move = (index: number, direction: number) => setFiles(current => {
    const next = index + direction
    if (next < 0 || next >= current.length) return current
    const sorted = [...current]
    ;[sorted[index], sorted[next]] = [sorted[next], sorted[index]]
    return sorted
  })
  return { files, busy, selected, rejected, importFiles, reset, setSelected, move, settings, setSettings, dismiss: () => setRejected([]) }
}

export function trialProject(template: TemplateId, files: readonly Source[], settings?: SeriesCompositionSettings): Project {
  const project = apply(newProject(template), { type: 'add', sources: [...files] })
  return settings ? apply(project, { type: 'v3', value: settings }) : project
}

export function TrialAssignments({ project, trial }: { project: Project; trial: ReturnType<typeof useTemplateTry> }) {
  const id = project.template.id
  if (!isSeriesComposition(id)) return null
  const settings = project.series.v3 ?? { count: 4 }
  const slots = sourceSlots(project, id)
  const unused = trial.files.filter(file => !slots.some(slot => slot.frame?.sourceId === file.id))
  const set = (next: SeriesCompositionSettings) => trial.setSettings(previous => ({ ...previous, [id]: next }))
  return <div className="trial-assignments">
    <label>Кадров в примерке<select value={settings.count} onChange={event => set({ ...settings, count: Number(event.target.value) })}>
      {Array.from({ length: 8 }, (_, i) => <option key={i + 3} value={i + 3}>{i + 3}</option>)}
    </select></label>
    {slots.map(slot => <label key={slot.key}>Исходник · {slot.tiles.map(two).join('–')}
      <select value={slot.frame?.id ?? ''} disabled={trial.busy}
        onChange={event => set({ ...settings, slots: assignSlot(project, id, slot.key, event.target.value) })}>
        {!slot.frame && <option value="" disabled>Нужен исходник</option>}
        {trial.files.map(file => <option key={file.id} value={file.id}>{file.name}</option>)}
      </select>
    </label>)}
    {unused.length > 0 && <p className="caption">Вне серии · {unused.map(file => file.name).join(', ')}</p>}
  </div>
}

export function TrialControls({ trial }: { trial: ReturnType<typeof useTemplateTry> }) {
  const input = useRef<HTMLInputElement>(null)
  const replace = useRef(false)
  const choose = (replaceSet: boolean) => { replace.current = replaceSet; input.current?.click() }
  return <>
    <div className="trial-controls">
      <div><strong>{trial.files.length ? 'Ваши скриншоты' : 'Как будут выглядеть ваши экраны?'}</strong>
        <p className="caption">{trial.files.length ? `Загружено · ${trial.files.length} из 10` : 'Примерьте один набор скриншотов в разных шаблонах.'}</p></div>
      {trial.files.length > 0 && <div className="trial-sources">{trial.files.map((source, i) => <div key={source.id}>
        <SourcePicture source={source} /><code>{two(i + 1)}</code>
        <div className="trial-order"><button disabled={trial.busy || i === 0} onClick={() => trial.move(i, -1)} aria-label={`Сдвинуть исходник ${i + 1} влево`}>‹</button>
          <button disabled={trial.busy || i === trial.files.length - 1} onClick={() => trial.move(i, 1)} aria-label={`Сдвинуть исходник ${i + 1} вправо`}>›</button></div>
      </div>)}</div>}
      <div className="actions">
        <button disabled={trial.busy} className={trial.files.length ? '' : 'primary'} onClick={() => choose(Boolean(trial.files.length))}>
          {trial.busy ? 'Проверяем файлы…' : trial.files.length ? 'Заменить исходники' : 'Примерить на своих скриншотах'}</button>
        {trial.files.length > 0 && <>
          <button disabled={trial.busy || trial.files.length >= maxFrames} onClick={() => choose(false)}>Добавить</button>
          <button onClick={trial.reset}>Сбросить примерку</button>
        </>}
      </div>
      <input ref={input} hidden type="file" multiple accept="image/png,image/jpeg,.png,.jpg,.jpeg" aria-label="Скриншоты для примерки"
        onChange={event => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void trial.importFiles(files, replace.current)
        }} />
    </div>
    {trial.rejected.length > 0 && <div className="alert" role="alert">
      {trial.rejected.map((message, i) => <p key={i}>{message}</p>)}
      <button onClick={() => choose(Boolean(trial.files.length))}>Повторить выбор</button>
      <button className="plain" onClick={trial.dismiss}>Убрать ошибки</button>
    </div>}
  </>
}

export function TrialFrames({ project, files, count }: { project: Project; files: readonly Source[]; count?: number }) {
  const sources = useMemo(() => new Map(files.map(file => [file.id, file])), [files])
  const targets = outputFrames(project, sources)
  return <div className={count ? 'trial-cover' : 'comparison-strip'}>
    {targets.slice(0, count).map(target => <figure key={target.frame.id}>
      <FramePicture target={target} width={180} priority={count ? 3 : 2} />
      {count === undefined && <figcaption>{two(target.index + 1)}</figcaption>}
    </figure>)}
  </div>
}
