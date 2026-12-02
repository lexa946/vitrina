import { useEffect, useRef, useState } from 'react'
import type { Format, Project, Source } from './model'
import { validCount } from './model'
import { BlobPicture } from './pictures'
import { messageFor } from './session'
import { templateFor, two } from './templates'
import { work } from './worker-client'
import type { Encoded } from './worker'

type Row = Omit<Encoded, 'blob' | 'thumb'> & { id: string; name: string; index: number; thumb?: Blob }
type Issue = { code: string; severity: 'warning' | 'error'; stage: 'compose' | 'series' | 'encode' | 'archive';
  frameId: string | null; params: Record<string, string | number>; message: string }
const OutputIssues: Record<string, string> = {
  OverLimit: 'Превышен лимит', WRONG_FORMAT: 'Неверный формат файла', WRONG_DIMENSIONS: 'Неверные размеры кадра',
}
type Result = {
  key: Project
  sources: ReadonlyMap<string, Source>
  run: number
  phase: 'preparing' | 'packing' | 'ready' | 'invalid' | 'error'
  rows: Row[]
  zip?: Blob
  error?: string
  frameId?: string
  issues: Issue[]
}
const hashes = new WeakMap<Blob, string>()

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
    const rows: Row[] = []
    const issues: Issue[] = []
    let frameId: string | undefined
    const publish = (phase: Result['phase'], extra?: Partial<Result>) => {
      if (active()) setResult({ key: project, sources, run, phase, rows: [...rows], issues: [...issues], ...extra })
    }
    const prepare = async () => {
      const files: { name: string; blob: Blob }[] = []
      const seen = new Map<string, number>()
      publish('preparing')
      for (const [index, frame] of project.frames.entries()) {
        frameId = frame.id
        const source = sources.get(frame.sourceId)
        if (!source) throw Error('MissingExportSource')
        const name = `${two(index + 1)}-frame.${format}`
        const digest = source.sha256 ?? hashes.get(source.blob) ?? await work('hash', source.blob, abort.signal, 1)
        hashes.set(source.blob, digest)
        const prior = seen.get(digest)
        if (prior !== undefined) issues.push({ code: 'DUPLICATE_SOURCE', severity: 'warning', stage: 'series', frameId,
          params: { firstFrame: project.frames[prior].id },
          message: `Повтор исходника кадра ${two(prior + 1)}.` })
        else seen.set(digest, index)
        const { blob, ...metadata } = await work('encode', { target: { project, frame, source, index }, format }, abort.signal, 1)
        if (!active()) return
        if (blob) files.push({ name, blob })
        rows.push({ ...metadata, id: frame.id, name, index })
        if (metadata.issue || !blob) issues.push({ code: metadata.issue === 'OverLimit' ? 'OVER_LIMIT' : metadata.issue ?? 'ENCODE_FAILED',
          severity: 'error', stage: 'encode', frameId, params: { name, bytes: metadata.bytes },
          message: OutputIssues[metadata.issue ?? ''] ?? 'Не удалось подготовить файл.' })
        for (const warning of metadata.warnings ?? []) issues.push({
          code: warning.startsWith('Выноска') ? 'DETAIL_OUTSIDE_CROP' : warning.startsWith('Заголовок не помещается') ? 'TITLE_CLIPPED' : 'TEXT_WARNING',
          severity: 'warning', stage: 'compose', frameId, params: {}, message: warning,
        })
        publish('preparing')
      }
      if (issues.some(issue => issue.severity === 'error')) { publish('invalid'); return }
      frameId = undefined
      publish('packing')
      const zip = await work('archive', { files }, abort.signal, 1)
      publish('ready', { zip })
    }
    void prepare().catch(error => {
      if (!active()) return
      const code = error instanceof Error ? error.message : ''
      const missing = code === 'MissingExportSource'
      const encoding = code === 'ExportEncodeFailed'
      const index = project.frames.findIndex(frame => frame.id === frameId)
      const name = index >= 0 ? `${two(index + 1)}-frame.${format}` : ''
      const message = missing ? 'Исходник кадра недоступен.' : encoding ? 'Не удалось закодировать кадр.' : messageFor(error)
      issues.push({ code: missing ? 'MISSING_SOURCE' : encoding ? 'ENCODE_FAILED' : frameId ? 'RENDER_FAILED' : 'ARCHIVE_FAILED',
        severity: 'error', stage: missing ? 'series' : encoding ? 'encode' : frameId ? 'compose' : 'archive', frameId: frameId ?? null,
        params: name ? { name } : {}, message })
      if (frameId && !rows.some(row => row.id === frameId)) rows.push({ id: frameId, index, name, bytes: 0,
        issue: missing ? 'MISSING_SOURCE' : 'RENDER_FAILED' })
      publish('error', { error: message, frameId })
    })
    return () => { abort.abort(); generation.current++ }
  }, [project, sources, run, cancelled, total, format])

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

  return <dialog className="export-dialog" ref={dialog} onCancel={event => { event.preventDefault(); onClose() }}>
    <div className="dialog-heading">
      <div>
        <h2>Экспорт серии</h2>
        <p>{project.series.appName || 'Без названия'} · {templateFor(project.template.id).name} · {total} кадр{total === 1 ? '' : total < 5 ? 'а' : 'ов'}</p>
      </div>
      <button className="icon-btn" aria-label="Закрыть экспорт" onClick={onClose}>×</button>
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
        Кадр {two(project.frames.findIndex(frame => frame.id === issue.frameId) + 1)} · {issue.message}
        {issue.frameId && <button className="plain" onClick={() => onFrame(issue.frameId!)}>Перейти к кадру</button>}
      </li>)}</ul>
    </section>}
    <div className="results">
      <table>
        <thead><tr><th>№</th><th>Имя файла</th><th>Размер</th><th>Вес</th></tr></thead>
        <tbody>
          {project.frames.map((frame, index) => {
            const row = current?.rows[index]
            const failed = current?.frameId === frame.id
            const name = `${two(index + 1)}-frame.${format}`
            return <tr key={frame.id} className={row?.issue || failed ? 'failed' : ''}>
              <td><code>{two(index + 1)}</code></td>
              <td><div className="result-name">
                {row?.thumb && <BlobPicture blob={row.thumb} />}
                <div><strong>{name}</strong>
                  {(row?.issue || failed) && <div>
                    <span>{current?.issues.find(issue => issue.frameId === frame.id && issue.severity === 'error')?.message ?? 'Ошибка обработки'} · </span>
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
      <button className="primary" disabled={!current?.zip} onClick={() => {
        if (current?.phase === 'ready' && current.zip && current.key === project &&
          !controller.current?.signal.aborted) {
          saveFile(current.zip, 'vitrina.zip')
          onDownload?.(project)
        }
      }}>Скачать ZIP</button>
    </div>
  </dialog>
}
