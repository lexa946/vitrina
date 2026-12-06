import { Zip, ZipPassThrough } from 'fflate'
import { decodeSource, validateOutput } from './images'
import { clearSource, loadFonts, rasterize, releaseRenderer, sourceBitmap, thumbnail, type RenderTarget } from './render'
import type { Format, Source } from '../model'
import type { RenderWarning } from './render-warning'

export type Encoded = { blob: Blob | null; bytes: number; issue: string | null; thumb: Blob; warnings?: RenderWarning[] }
export type Tasks = {
  probe: { input: null; output: null }
  import: { input: { file: File; draftId: string }; output: Source }
  source: { input: Source; output: ImageBitmap }
  hash: { input: Blob; output: string }
  render: { input: { target: RenderTarget; width: number; reuseBase?: boolean }; output: { bitmap: ImageBitmap; warnings: RenderWarning[] } }
  encode: { input: { target: RenderTarget; format: Format }; output: Encoded }
  projectThumb: { input: RenderTarget; output: Blob }
  archive: { input: { files: { name: string; blob: Blob }[] }; output: Blob }
  release: { input: null; output: null }
}
export type TaskName = keyof Tasks
export type Request = { [K in TaskName]: { id: number; task: K; input: Tasks[K]['input'] } }[TaskName]

const worker = self as unknown as DedicatedWorkerGlobalScope
const cancelled = new Set<number>()
let active = 0
const handlers: { [K in TaskName]: (input: Tasks[K]['input'], check: () => void) => Promise<Tasks[K]['output']> } = {
  async probe() {
    await loadFonts()
    const canvas = new OffscreenCanvas(2, 2)
    if (!canvas.getContext('2d') || (await canvas.convertToBlob({ type: 'image/jpeg' })).type !== 'image/jpeg' ||
      (await canvas.convertToBlob()).type !== 'image/png') throw Error('CanvasUnavailable')
    return null
  },
  async import({ file, draftId }) {
    clearSource()
    const { header, bitmap } = await decodeSource(file)
    try {
      return {
        id: crypto.randomUUID(), draftId, name: file.name, blob: file, byteLength: file.size,
        mime: header.mime, rawWidth: header.width, rawHeight: header.height, width: bitmap.width, height: bitmap.height,
      }
    } finally { bitmap.close() }
  },
  async source(source) {
    const bitmap = await sourceBitmap(source)
    return thumbnail(bitmap, Math.min(216, Math.max(1, Math.floor(384 * bitmap.width / bitmap.height))))
  },
  async hash(blob) {
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
    return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  },
  async render({ target, width, reuseBase }, check) {
    check()
    const { canvas, warnings } = await rasterize(target, reuseBase)
    check()
    return { bitmap: width === canvas.width ? await createImageBitmap(canvas) : thumbnail(canvas, width), warnings }
  },
  async encode({ target, format }, check) {
    const { canvas, warnings } = await rasterize(target)
    check()
    const blob = await canvas.convertToBlob(format === 'png'
      ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.92 }).catch(() => { throw Error('ExportEncodeFailed') })
    check()
    const issue = await validateOutput(blob, format)
    if (!issue) {
      const verified = await createImageBitmap(blob).catch(() => { throw Error('ExportEncodeFailed') })
      verified.close()
      check()
    }
    const small = new OffscreenCanvas(72, 128)
    small.getContext('2d')!.drawImage(canvas, 0, 0, 72, 128)
    return { blob: issue ? null : blob, bytes: blob.size, issue, thumb: await small.convertToBlob(), warnings }
  },
  async projectThumb(target, check) {
    const { canvas } = await rasterize(target)
    const small = new OffscreenCanvas(180, 320)
    small.getContext('2d')!.drawImage(canvas, 0, 0, 180, 320)
    for (const quality of [0.86, 0.72, 0.55]) {
      check()
      const blob = await small.convertToBlob({ type: 'image/jpeg', quality })
      if (blob.type === 'image/jpeg' && blob.size <= 128 * 1024) return blob
    }
    throw Error('InvalidThumbnail')
  },
  async archive({ files }, check) {
    const parts: Uint8Array<ArrayBuffer>[] = []
    let failed = false
    let finished = false
    const zip = new Zip((error, chunk, last) => {
      if (error) failed = true
      else parts.push(new Uint8Array(chunk))
      finished = last
    })
    for (const { name, blob } of files) {
      check()
      const file = new ZipPassThrough(name)
      zip.add(file)
      file.push(new Uint8Array(await blob.arrayBuffer()), true)
      check()
    }
    zip.end()
    if (failed || !finished) throw Error('ArchiveFailed')
    return new Blob(parts, { type: 'application/zip' })
  },
  async release() {
    releaseRenderer()
    return null
  },
}

worker.onmessage = async ({ data }: MessageEvent<Request | { cancel: number }>) => {
  if ('cancel' in data) {
    if (data.cancel === active) cancelled.add(data.cancel)
    return
  }
  const { id, task, input } = data
  active = id
  const check = () => { if (cancelled.has(id)) throw Error('Cancelled') }
  try {
    // The discriminated request pairs the task and its input before this dispatch.
    const run = handlers[task] as (input: Request['input'], check: () => void) => Promise<Tasks[TaskName]['output']>
    const output = await run(input, check)
    const bitmap = output instanceof ImageBitmap ? output :
      output && typeof output === 'object' && 'bitmap' in output ? output.bitmap : null
    if (cancelled.has(id)) {
      bitmap?.close()
      check()
    }
    worker.postMessage({ id, output }, bitmap ? [bitmap] : [])
  } catch (error) {
    worker.postMessage({ id, error: error instanceof Error ? error.message : 'RenderFailed' })
  } finally {
    cancelled.delete(id)
    active = 0
  }
}
