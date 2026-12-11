import { messageFor } from '../error-message'
import { validCount, type Project, type Source } from '../model'
import { missingScreens, outputFrames } from '../templates/output-frames'
import { isSeriesComposition } from '../templates/template-registry'
import { resolveSeries } from '../templates/series-layout'
import type { RenderWarning } from '../rendering/render-warning'
import { two } from '../templates/templates'
import type { Encoded } from '../rendering/worker'
import { work } from '../rendering/worker-client'

type Row = Omit<Encoded, 'blob' | 'thumb' | 'warnings'> & { id: string; name: string; index: number; thumb?: Blob }
type Issue = (RenderWarning & { severity: 'warning'; stage: 'compose'; frameId: string }) | {
  code: string
  severity: 'warning' | 'error'
  stage: 'render' | 'series' | 'encode' | 'archive'
  frameId: string | null
  params: Record<string, string | number>
  message: string
}
type Report = { rows: Row[]; issues: Issue[] }
export type ExportProgress = Report & { phase: 'preparing' | 'packing' }
export type ExportOutcome = Report & (
  | { phase: 'ready'; zip: Blob }
  | { phase: 'invalid' }
  | { phase: 'error'; error: string; frameId?: string }
)

const outputMessages: Record<string, string> = {
  OverLimit: 'Превышен лимит',
  WRONG_FORMAT: 'Неверный формат файла',
  WRONG_DIMENSIONS: 'Неверные размеры кадра',
}
const hashes = new WeakMap<Blob, string>()

export async function prepareExport(
  project: Project,
  sources: ReadonlyMap<string, Source>,
  signal: AbortSignal,
  onProgress: (progress: ExportProgress) => void,
): Promise<ExportOutcome | null> {
  if (signal.aborted) return null

  const rows: Row[] = []
  const issues: Issue[] = []
  const report = () => ({ rows: [...rows], issues: [...issues] })
  const targets = outputFrames(project, sources)
  if (!validCount(targets.length) || missingScreens(project, sources).length) return { ...report(), phase: 'invalid' }

  const format = project.series.exportFormat
  const filename = (index: number) => `${two(index + 1)}-frame.${format}`
  const files: { name: string; blob: Blob }[] = []
  const seen = new Map<string, number>()
  const id = project.template.id
  const layout = isSeriesComposition(id) ? resolveSeries(project, id) : undefined
  let frameId: string | undefined

  onProgress({ ...report(), phase: 'preparing' })
  try {
    for (const target of targets) {
      const { frame, index, source } = target
      if (signal.aborted) return null
      frameId = frame.id
      if (!source && !layout) throw Error('MissingExportSource')
      const name = filename(index)
      const inputs = layout ? layout.frames[index].slots.filter(slot => slot.tiles[0] === index + 1)
        .map(slot => sources.get(slot.frame!.sourceId)!) : [source!]
      for (const input of inputs) {
        const digest = input.sha256 ?? hashes.get(input.blob) ?? await work('hash', input.blob, signal, 1)
        if (signal.aborted) return null
        hashes.set(input.blob, digest)
        const prior = seen.get(digest)
        if (prior !== undefined) issues.push({
          code: 'DUPLICATE_SOURCE', severity: 'warning', stage: 'series', frameId,
          params: { firstFrame: targets[prior].frame.id },
          message: `Повтор исходника кадра ${two(prior + 1)}.`,
        })
        else seen.set(digest, index)
      }
      const { blob, warnings, ...metadata } = await work('encode', { target, format }, signal, 1)
      if (signal.aborted) return null
      if (blob) files.push({ name, blob })
      rows.push({ ...metadata, id: frame.id, name, index })
      if (metadata.issue || !blob) issues.push({
        code: metadata.issue === 'OverLimit' ? 'OVER_LIMIT' : metadata.issue ?? 'ENCODE_FAILED',
        severity: 'error', stage: 'encode', frameId, params: { name, bytes: metadata.bytes },
        message: outputMessages[metadata.issue ?? ''] ?? 'Не удалось подготовить файл.',
      })
      for (const warning of warnings ?? []) issues.push({
        ...warning, severity: 'warning', stage: 'compose', frameId,
      })
      onProgress({ ...report(), phase: 'preparing' })
    }

    if (signal.aborted) return null
    if (issues.some(issue => issue.severity === 'error')) return { ...report(), phase: 'invalid' }
    frameId = undefined
    onProgress({ ...report(), phase: 'packing' })
    if (signal.aborted) return null
    const zip = await work('archive', { files }, signal, 1)
    if (signal.aborted) return null
    return { ...report(), phase: 'ready', zip }
  } catch (error) {
    if (signal.aborted) return null
    const code = error instanceof Error ? error.message : ''
    const missing = code === 'MissingExportSource'
    const encoding = code === 'ExportEncodeFailed'
    const index = targets.findIndex(target => target.frame.id === frameId)
    const name = index >= 0 ? filename(index) : ''
    const message = missing ? 'Исходник кадра недоступен.' : encoding ? 'Не удалось закодировать кадр.' : messageFor(error)
    issues.push({
      code: missing ? 'MISSING_SOURCE' : encoding ? 'ENCODE_FAILED' : frameId ? 'RENDER_FAILED' : 'ARCHIVE_FAILED',
      severity: 'error', stage: missing ? 'series' : encoding ? 'encode' : frameId ? 'render' : 'archive', frameId: frameId ?? null,
      params: name ? { name } : {}, message,
    })
    if (frameId && !rows.some(row => row.id === frameId)) rows.push({
      id: frameId, index, name, bytes: 0, issue: missing ? 'MISSING_SOURCE' : 'RENDER_FAILED',
    })
    return { ...report(), phase: 'error', error: message, frameId }
  }
}
