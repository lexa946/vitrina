import type { Frame, Project, Source, TemplateId } from '../model'
import { encodeProject } from '../project-codec'
import { type ProjectHead, type ProjectSnapshot } from './contracts'
import { work } from '../rendering/worker-client'
import { outputFrames } from '../templates/output-frames'

export const cabinetEnabled = import.meta.env.VITE_CABINET_ENABLED === '1' ||
  (import.meta.env.DEV && import.meta.env.VITE_CABINET_TEST === '1')
export const cabinetOrigin = import.meta.env.VITE_CABINET_ORIGIN ?? location.origin
export type Account = { id: string; email: string; isAdmin: boolean; isPro?: boolean; proExpiresAt?: string | null }
export type Identity = { account: Account | null; csrf?: string; testMode: boolean }
export type Credentials = { account: Account; csrf: string }
export type CloudSnapshot = ProjectSnapshot
export type CloudHead = ProjectHead<CloudSnapshot>
export type FileRef = Omit<Source, 'id' | 'draftId' | 'blob' | 'name' | 'byteLength'> & {
  assetId: string; kind: 'source' | 'thumbnail'; bytes: number; url: string
}
export type CloudDetail = CloudHead & { files: FileRef[] }
export type Card = Omit<CloudHead, 'snapshot'> & {
  projectName: string; frameCount: number; template: { id: TemplateId; version: 1 };
  thumbnailUrl: string | null; locked?: boolean; deletionPending: boolean
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly data: Record<string, unknown> = {}) {
    super(code)
  }
}
type Options = { method?: string; body?: object | Blob; key?: string; revision?: number; signal?: AbortSignal }

async function request(path: string, options: Options, credentials?: Credentials) {
  const { method = 'GET', body, key, revision, signal } = options
  const url = new URL(path.startsWith('/api/v1/') ? path : '/api/v1' + path, location.origin)
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/v1/')) throw Error('InvalidApiUrl')
  const timeout = AbortSignal.timeout(body instanceof Blob ? 120_000 : 25_000)
  let response: Response
  try {
    response = await fetch(url, {
      method, signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: {
        'X-Skrinpak-Snapshot-Schema': '2',
        ...(credentials ? { 'x-skrinpak-account': credentials.account.id } : {}),
        ...(credentials && method !== 'GET' ? { 'x-csrf-token': credentials.csrf } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
        ...(revision !== undefined ? { 'If-Match': `"${revision}"` } : {}),
        ...(body ? { 'Content-Type': body instanceof Blob ? 'application/octet-stream' : 'application/json' } : {}),
      },
      body: body instanceof Blob || body === undefined ? body : JSON.stringify(body),
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(0, navigator.onLine ? 'ConnectionFailed' : 'Offline')
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({})) as Record<string, unknown>
    const retry = response.headers.get('Retry-After')
    if (retry && !data.retryAfter) data.retryAfter = Number(retry)
    throw new ApiError(response.status, typeof data.code === 'string' ? data.code : 'ServiceUnavailable', data)
  }
  return response
}

export async function api<T>(path: string, options: Options = {}, credentials?: Credentials): Promise<T> {
  const response = await request(path, options, credentials)
  return response.status === 204 ? undefined as T : response.json()
}

export async function file(path: string, credentials: Credentials, signal: AbortSignal) {
  return (await request(path, { signal }, credentials)).blob()
}

export const errorText = (error: unknown) => {
  const code = error instanceof Error ? error.message : ''
  switch (code) {
    case 'InvalidEmail': return 'Проверьте адрес электронной почты.'
    case 'InvalidOrExpiredCode': return 'Код неверный или просрочен. Проверьте код или запросите новый.'
    case 'EmailDeliveryFailed': return 'Не удалось отправить письмо. Повторите попытку через минуту.'
    case 'RetryLater': return 'Повторите запрос после паузы.'
    case 'OriginRejected': return `Для входа откройте кабинет по адресу ${cabinetOrigin}.`
    case 'Offline': return 'Нет сети. Изменения остаются в этой вкладке.'
    case 'ConnectionFailed':
    case 'ServiceUnavailable': return 'Сервис кабинета не отвечает. Проверьте запуск стенда и повторите попытку.'
    case 'SaveFailed': return 'Не удалось сохранить правки перед выходом. Повторите попытку или останьтесь в редакторе.'
    case 'DeletionUnavailable': return 'Удаление временно недоступно. Попробуйте позже.'
    case 'ConfirmationMismatch': return 'Введите адрес электронной почты этого аккаунта.'
    case 'DeletionPending': return 'Удаление ещё выполняется. Повторите проверку.'
    case 'RevisionConflict': return 'Проект изменился на другом устройстве.'
    case 'NotFound': return 'Проект или файл недоступен.'
    case 'ProjectNameTaken': return 'Проект с таким названием уже есть. Выберите другое название.'
    case 'ProjectLocked': return 'Этот проект доступен только с PRO.'
    case 'ProRequired': return 'Для этого шаблона нужен PRO.'
    case 'ProjectLimitReached': return 'Достигнут лимит облачных проектов. Удалите доступный проект в разделе «Мои проекты» и повторите попытку.'
    case 'QuotaExceeded':
    case 'UploadQuotaExceeded': return 'Достигнут лимит места.'
    case 'InvalidProject': return 'Сервер отклонил данные проекта. Проверьте доступность шаблона и длину полей: до 120 символов в названии проекта, до 80 в имени приложения и до 500 в заголовке и подписи.'
    case 'ClientUpgradeRequired': return 'Обновите вкладку, чтобы открыть или сохранить эту версию проекта.'
    case 'InvalidFit': return 'Проверьте границы обрезки и положение скриншота.'
    case 'EditorWriteDisabled': return 'Запись новых настроек временно отключена.'
    case 'ImportSnapshotMismatch': return 'На сервере уже зарезервирован перенос другой ревизии локального проекта.'
    case 'SignInRequired':
    case 'AccountChanged': return 'Войдите снова в исходный аккаунт.'
    default: return 'Кабинет временно недоступен. Повторите попытку.'
  }
}

export async function mapTwo<T, U>(input: T[], run: (input: T, index: number) => Promise<U>) {
  const result: U[] = []
  for (let cursor = 0; cursor < input.length; cursor += 2) {
    result.push(...await Promise.all(input.slice(cursor, cursor + 2).map((value, i) => run(value, cursor + i))))
  }
  return result
}

export async function retry<T>(action: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try { return await action() } catch (error) {
      if (!(error instanceof ApiError) || attempt >= 2 || error.code === 'Offline' ||
        !(error.status === 0 || error.status === 429 || error.status >= 500 || error.code === 'UploadInProgress')) throw error
      const suggested = typeof error.data.retryAfter === 'number' ? error.data.retryAfter * 1000 : 0
      if (suggested > 10_000) throw error
      await new Promise<void>((resolve, reject) => {
        const cancel = () => { clearTimeout(timer); reject(signal.reason) }
        const timer = setTimeout(() => { signal.removeEventListener('abort', cancel); resolve() },
          Math.max(suggested, 350 * 2 ** attempt))
        signal.addEventListener('abort', cancel, { once: true })
        if (signal.aborted) { signal.removeEventListener('abort', cancel); cancel() }
      })
    }
  }
}

export type UploadScope = { scopeKind: 'project' | 'draft-import' | 'project-fork'; scopeId: string }
type UploadIntent = { uploadId: string; state: string; assetId?: string }
async function upload(blob: Blob, kind: FileRef['kind'], scope: UploadScope, credentials: Credentials, signal: AbortSignal) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  const sha256 = Array.from(hash, value => value.toString(16).padStart(2, '0')).join('')
  const intent = await retry(() => api<UploadIntent>('/uploads', {
    method: 'POST', body: { ...scope, kind, bytes: blob.size, sha256 }, signal,
  }, credentials), signal)
  if (intent.assetId) return intent.assetId
  const stored = await retry(() => api<UploadIntent>(`/uploads/${intent.uploadId}/content`, { method: 'PUT', body: blob, signal }, credentials), signal)
  if (!stored.assetId) throw Error('AssetsNotReady')
  return stored.assetId
}

export async function stage(
  project: Project, sources: ReadonlyMap<string, Source>, name: string, scope: UploadScope,
  credentials: Credentials, signal: AbortSignal, known = new Map<string, string>(),
  progress?: (done: number, total: number) => void, existingThumbnail?: string | null,
): Promise<CloudSnapshot> {
  let done = 0
  const ids = [...new Set(project.frames.map(frame => frame.sourceId))]
  const total = ids.length + Number(ids.length > 0)
  progress?.(0, total)
  await mapTwo(ids, async id => {
    const source = sources.get(id)
    if (!source) throw Error('BrokenReferences')
    if (!known.has(id)) known.set(id, await upload(source.blob, 'source', scope, credentials, signal))
    progress?.(++done, total)
  })
  const first = project.frames[0]
  const frames: Frame[] = project.frames.map(frame => {
    const sourceId = known.get(frame.sourceId)!
    return { ...frame, sourceId, detail: frame.detail ? { ...frame.detail, sourceId } : undefined,
      fit: frame.fit ? { ...frame.fit, sourceId } : undefined }
  })
  const thumbnailAssetId = existingThumbnail !== undefined ? existingThumbnail : first ? await upload(await work('projectThumb',
    outputFrames(project, sources)[0], signal, 1), 'thumbnail', scope, credentials, signal) : null
  progress?.(total, total)
  return { schemaVersion: encodeProject(project).schemaVersion, template: project.template, projectName: name,
    series: project.series, frames, thumbnailAssetId }
}
