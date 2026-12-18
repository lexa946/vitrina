import { track } from '../analytics'
import { useEffect, useRef, useState } from 'react'
import type { Format, Project, Source } from '../model'
import { validCount } from '../model'
import { BlobPicture } from '../rendering/pictures'
import { prepareExport, type ExportOutcome, type ExportProgress } from './prepare-export'
import { renderWarningMessage } from '../rendering/render-warning'
import { outputPlan } from '../templates/output-frames'
import { templateFor, two } from '../templates/templates'

type Result = (ExportProgress | ExportOutcome) & {
  key: Project
  sources: ReadonlyMap<string, Source>
  run: number
}
export type ExportTextField = { field: 'title' | 'sideText'; zone?: number }

export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const sizeNumber = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 })

function formatSize(bytes: number) {
  return bytes >= 1_000_000
    ? `${sizeNumber.format(bytes / 1_000_000)} МБ`
    : `${sizeNumber.format(bytes / 1_000)} КБ`
}

export function archiveName(name: string) {
  const slug = name.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
  if (!slug) return 'skrinpak.zip'
  return /(^|-)rustore$/.test(slug) ? `${slug}.zip` : `${slug}-rustore.zip`
}

export function ExportDialog({ demo, project, projectName, sources, onClose, onFormat, onFrame, onText, onDownload, unsaved }: {
  demo?: boolean
  projectName: string
  project: Project; sources: ReadonlyMap<string, Source>; onClose: () => void
  onFormat: (format: Format) => void; onFrame: (id: string) => void
  onText: (id: string, field: ExportTextField) => void
  onDownload?: (project: Project) => void; unsaved?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [result, setResult] = useState<Result>()
  const [cancelled, setCancelled] = useState(false)
  const [run, setRun] = useState(0)
  const generation = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const format = project.series.exportFormat
  const zipName = archiveName(projectName)
  const current = !cancelled && result?.key === project && result.sources === sources && result.run === run ? result : null
  const plan = outputPlan(project, sources)
  const frames = plan.targets.map(target => target.frame)
  const total = frames.length
  const missing = !plan.ready && validCount(total)

  useEffect(() => { dialog.current?.showModal() }, [])
  useEffect(() => {
    if (cancelled || !validCount(total) || missing) return
    const abort = new AbortController()
    controller.current = abort
    const id = ++generation.current
    const active = () => !abort.signal.aborted && generation.current === id
    const publish = (next: ExportProgress | ExportOutcome) => {
      if (active()) setResult({ ...next, key: project, sources, run })
    }
    if (!demo) track('export', project)
    void prepareExport(project, sources, abort.signal, publish).then(outcome => {
      if (outcome && active()) {
        if (!demo) track(outcome.phase === 'ready' ? 'ready' : 'export_error', project)
        publish(outcome)
      }
    })
    return () => { abort.abort(); generation.current++ }
  }, [project, sources, run, cancelled, total, missing, demo])

  const close = () => {
    controller.current?.abort()
    dialog.current?.close()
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
  const status = cancelled ? 'Подготовка отменена' : missing ? (plan.layout ? 'Назначьте исходники всем телефонам.' : 'Добавьте недостающие скриншоты.') :
    !validCount(total) ? 'Для экспорта нужно от 3 до 10 кадров.' :
    current?.phase === 'packing' ? 'Собираем ZIP' :
    current?.phase === 'ready' ? `${total} ${format.toUpperCase()} в архиве ${zipName}` :
    current?.phase === 'invalid' ? (format === 'png' && current.issues.some(issue => issue.code === 'OVER_LIMIT')
      ? 'Лимит кадра — 3 000 000 байт. Попробуйте JPG.' : 'Откройте проблемный кадр, чтобы изменить его.') :
    current?.phase === 'error' ? current.frameId ? 'Не удалось подготовить ZIP.' : current.error
      : `Готовим актуальную серию · ${current?.rows.length ?? 0} из ${total}`
  const preparing = validCount(total) && !missing && !cancelled && (!current || ['preparing', 'packing'].includes(current.phase))
  const retry = cancelled || current?.phase === 'error'
  const warnings = current?.issues.filter(issue => issue.severity === 'warning') ?? []
  const issueText = (issue: typeof warnings[number]) => issue.stage === 'compose' ? renderWarningMessage(issue) : issue.message
  const issueAction = (issue: typeof warnings[number]) => {
    const id = issue.frameId
    if (!id) return null
    if (issue.stage === 'compose' && issue.code === 'TEXT_CLIPPED') {
      const { field, zone } = issue.params
      if (field === 'title' || field === 'sideText') {
        return <button className="plain" onClick={() => onText(id, { field, zone })}>Перейти к полю</button>
      }
    }
    return <button className="plain" onClick={() => onFrame(id)}>Перейти к кадру</button>
  }

  return <dialog className="export-dialog series-export-dialog" aria-labelledby="export-heading" ref={dialog} onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-heading">
      <div>
        <h2 id="export-heading">Экспорт серии</h2>
        <p>{project.series.appName || 'Без названия'} · {templateFor(project.template.id).name} · {total} кадр{total === 1 ? '' : total < 5 ? 'а' : 'ов'}</p>
      </div>
      <button className="export-close" aria-label="Закрыть экспорт" onClick={close}><span aria-hidden="true">×</span><span>← К предпросмотру</span></button>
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
        Кадр {two(frames.findIndex(frame => frame.id === issue.frameId) + 1)} · {issueText(issue)}
        {issueAction(issue)}
      </li>)}</ul>
    </section>}
    <div className="results">
      <table>
        <thead><tr><th>Имя файла</th><th>Вес</th><th>Статус</th><th aria-label="Скачать файл" /></tr></thead>
        <tbody>
          {frames.map((frame, index) => {
            const row = current?.rows[index]
            const failed = current?.phase === 'error' && current.frameId === frame.id
            const failure = current?.issues.find(issue => issue.frameId === frame.id && issue.severity === 'error')
            const failureMessage = failure && failure.stage !== 'compose' ? failure.message : 'Ошибка обработки'
            const name = row?.name ?? `${two(index + 1)}.${format}`
            const rowWarnings = warnings.filter(issue => issue.frameId === frame.id)
            const hasError = row?.issue || failed || failure
            const file = !hasError && row?.blob
            const rowStatus = hasError ? 'Ошибка' : rowWarnings.some(issue => issue.code === 'TEXT_CLIPPED') ? 'Текст обрезан' :
              rowWarnings.length ? 'Предупреждение' : row ? 'Готов' : 'Ожидает'
            return <tr key={frame.id} className={hasError ? 'failed' : rowWarnings.length ? 'warned' : ''}>
              <td><div className="result-name">
                {row?.thumb && <BlobPicture blob={row.thumb} />}
                <div><strong>{name}</strong>
                  {hasError && <div>
                    <span>{failureMessage} · </span>
                    <button className="plain" onClick={() => onFrame(frame.id)}>Перейти к кадру</button>
                  </div>}
                </div>
              </div></td>
              <td title={row?.bytes ? `${row.bytes} байт` : undefined}><code>{row?.bytes ? formatSize(row.bytes) : '—'}</code></td>
              <td className="export-file-status"><span>{rowStatus}</span>
                {rowWarnings.length > 0 && <ul className="export-file-warnings">{rowWarnings.map((issue, i) => <li key={i}>
                  <span>{issueText(issue)}</span>{issueAction(issue)}</li>)}</ul>}
              </td>
              <td className="export-download">
                <button disabled={!file} aria-label={`Скачать ${name}`} title={`Скачать ${name}`}
                  onClick={() => { if (file && !controller.current?.signal.aborted) saveFile(file, name) }}>
                  <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
                  </svg>
                </button>
              </td>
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
          saveFile(current.zip, zipName)
          if (!demo) track('download', project)
          onDownload?.(project)
        }
      }}>Скачать ZIP</button>
    </div>
  </dialog>
}
