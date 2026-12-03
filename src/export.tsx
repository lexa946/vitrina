import { useEffect, useRef, useState } from 'react'
import type { Format, Project, Source } from './model'
import { validCount } from './model'
import { BlobPicture } from './pictures'
import { prepareExport, type ExportOutcome, type ExportProgress } from './prepare-export'
import { renderWarningMessage } from './render-warning'
import { templateFor, two } from './templates'

type Result = (ExportProgress | ExportOutcome) & {
  key: Project
  sources: ReadonlyMap<string, Source>
  run: number
}

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ExportDialog({ project, sources, onClose, onFormat, onFrame, onDownload, unsaved }: {
  project: Project; sources: ReadonlyMap<string, Source>; onClose: () => void
  onFormat: (format: Format) => void; onFrame: (id: string) => void
  onDownload?: (project: Project) => void; unsaved?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [result, setResult] = useState<Result>()
  const [cancelled, setCancelled] = useState(false)
  const [run, setRun] = useState(0)
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const format = project.series.exportFormat
  const current = !cancelled && result?.key === project && result.sources === sources && result.run === run ? result : null
  const total = project.frames.length

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    if (cancelled || !validCount(total)) return
    const abort = new AbortController()
    controller.current = abort
    const id = ++generation.current
    const active = () => !abort.signal.aborted && generation.current === id
    const publish = (next: ExportProgress | ExportOutcome) => {
      if (active()) setResult({ ...next, key: project, sources, run })
    }
    void prepareExport(project, sources, abort.signal, publish).then(outcome => {
      if (outcome) publish(outcome)
    })
    return () => { abort.abort(); generation.current++ }
  }, [project, sources, run, cancelled, total])

  const close = () => {
    controller.current?.abort()
    onClose()
  }

  const changeFormat = (next: Format) => {
    if (next === format) return
    controller.current?.abort()
    setResult(undefined)
    setRun(value => value + 1)
    setCancelled(false)
    onFormat(next)
  }
  const status = cancelled ? 'Подготовка отменена' : !validCount(total) ? 'Для экспорта нужно от 3 до 10 кадров.' :
    current?.phase === 'packing' ? 'Собираем ZIP' :
    current?.phase === 'ready' ? `${total} ${format.toUpperCase()} в архиве vitrina.zip` :
    current?.phase === 'invalid' ? (format === 'png' && current.issues.some(issue => issue.code === 'OVER_LIMIT')
      ? 'Лимит кадра — 3 000 000 байт. Попробуйте JPG.' : 'Откройте проблемный кадр, чтобы изменить его.') :
    current?.phase === 'error' ? current.frameId ? 'Не удалось подготовить ZIP.' : current.error
      : `Готовим актуальную серию · ${current?.rows.length ?? 0} из ${total}`
  const preparing = validCount(total) && !cancelled && (!current || ['preparing', 'packing'].includes(current.phase))
  const retry = cancelled || current?.phase === 'error'
  const warnings = current?.issues.filter(issue => issue.severity === 'warning') ?? []

  return <dialog className="export-dialog" ref={dialog} onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-heading">
      <div>
        <h2>Экспорт серии</h2>
        <p>{project.series.appName || 'Без названия'} · {templateFor(project.template.id).name} · {total} кадр{total === 1 ? '' : total < 5 ? 'а' : 'ов'}</p>
      </div>
      <button className="icon-btn" aria-label="Закрыть экспорт" onClick={close}>×</button>
    </div>
    <div className="export-settings">
      <div><strong>Формат файлов</strong><div className="segments">
        {(['png', 'jpg'] as const).map(item =>
          <button key={item} aria-pressed={format === item} onClick={() => changeFormat(item)}>{item.toUpperCase()}</button>,
        )}
      </div></div>
      <div><strong>Размер кадра</strong><code>1080 × 1920 px</code></div>
    </div>
    {warnings.length > 0 && <section className="export-warnings" aria-label="Предупреждения">
      <strong>Предупреждения · {warnings.length}</strong>
      <ul>{warnings.map((issue, i) => <li key={i}>
        Кадр {two(project.frames.findIndex(frame => frame.id === issue.frameId) + 1)} · {issue.stage === 'compose' ? renderWarningMessage(issue) : issue.message}
        {issue.frameId && <button className="plain" onClick={() => onFrame(issue.frameId!)}>Перейти к кадру</button>}
      </li>)}</ul>
    </section>}
    <div className="results">
      <table>
        <thead><tr><th>№</th><th>Имя файла</th><th>Размер</th><th>Вес</th></tr></thead>
        <tbody>
          {project.frames.map((frame, index) => {
            const row = current?.rows[index]
            const failed = current?.phase === 'error' && current.frameId === frame.id
            const failure = current?.issues.find(issue => issue.frameId === frame.id && issue.severity === 'error')
            const failureMessage = failure && failure.stage !== 'compose' ? failure.message : 'Ошибка обработки'
            const name = `${two(index + 1)}-frame.${format}`
            return <tr key={frame.id} className={row?.issue || failed ? 'failed' : ''}>
              <td><code>{two(index + 1)}</code></td>
              <td><div className="result-name">
                {row?.thumb && <BlobPicture blob={row.thumb} />}
                <div><strong>{name}</strong>
                  {(row?.issue || failed) && <div>
                    <span>{failureMessage} · </span>
                    <button className="plain" onClick={() => onFrame(frame.id)}>Перейти к кадру</button>
                  </div>}
                </div>
              </div></td>
              <td><code>{row?.bytes && row.issue !== 'WRONG_DIMENSIONS' ? '1080 × 1920 px' : '—'}</code></td>
              <td title={row?.bytes ? `${row.bytes} байт` : undefined}><code>{row?.bytes ? `${new Intl.NumberFormat('ru').format(row.bytes)} Б` : '—'}</code></td>
            </tr>
          })}
        </tbody>
      </table>
    </div>
    <div className="export-footer">
      {unsaved && <p>Статус в кабинете обновляется при скачивании сохранённой версии.</p>}
      <p role="status">{status}</p>
      {preparing && <button onClick={() => { controller.current?.abort(); setResult(undefined); setCancelled(true) }}>Отменить</button>}
      {retry && <button onClick={() => { setCancelled(false); setResult(undefined); setRun(value => value + 1) }}>Подготовить снова</button>}
      <button className="primary" disabled={current?.phase !== 'ready'} onClick={() => {
        if (current?.phase === 'ready' && current.key === project && current.sources === sources && current.run === run &&
          !controller.current?.signal.aborted) {
          saveFile(current.zip, 'vitrina.zip')
          onDownload?.(project)
        }
      }}>Скачать ZIP</button>
    </div>
  </dialog>
}
