import { useEffect, useRef, useState } from 'react'
import { apply, newProject, maxFrames, type Project, type Source, type TemplateId } from './model'
import { FramePicture, SourcePicture } from './pictures'
import { messageFor } from './session'
import { two } from './templates'
import { work } from './worker-client'

export function useTemplateTry() {
  const [files, setFiles] = useState<Source[]>([])
  const [rejected, setRejected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<TemplateId>('clean')
  const request = useRef<AbortController | null>(null)
  const reset = () => {
    request.current?.abort()
    if (files.length || request.current) void work('release', null, undefined, 8).catch(() => {})
    request.current = null
    setFiles([])
    setRejected([])
    setBusy(false)
    setSelected('clean')
  }
  useEffect(() => () => request.current?.abort(), [])
  async function importFiles(input: File[], replace: boolean) {
    if (!input.length) return
    request.current?.abort()
    const operation = request.current = new AbortController()
    const accepted: Source[] = []
    const errors: string[] = []
    const draftId = crypto.randomUUID()
    setBusy(true)
    try {
      for (const file of input) {
        try {
          if (accepted.length + (replace ? 0 : files.length) >= maxFrames) throw Error('SeriesFull')
          accepted.push(await work('import', { file, draftId }, operation.signal, 2))
        } catch (reason) {
          if (operation.signal.aborted) return
          errors.push(`${file.name} · ${messageFor(reason)}`)
        }
      }
      if (operation.signal.aborted) return
      if (accepted.length && (!replace || !errors.length)) setFiles(replace ? accepted : [...files, ...accepted])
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
  return { files, busy, selected, rejected, importFiles, reset, setSelected, move, dismiss: () => setRejected([]) }
}

export function trialProject(template: TemplateId, files: readonly Source[]): Project {
  return apply(newProject(template), { type: 'add', sources: [...files] })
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
  return <div className={count ? 'trial-cover' : 'comparison-strip'}>
    {project.frames.slice(0, count).map((frame, index) => <figure key={frame.id}>
      <FramePicture target={{ project, frame, source: files[index], index }} width={180} priority={count ? 3 : 2} />
      {count === undefined && <figcaption>{two(index + 1)}</figcaption>}
    </figure>)}
  </div>
}
