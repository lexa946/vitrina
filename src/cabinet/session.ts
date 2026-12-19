import { track } from '../analytics'
import { addTarget, prepareProjectImport, type ImportTarget } from '../editor/import-batch'
import { thumbnailComposition, type Command, type Project, type Source } from '../model'
import { sameProjectValue } from '../project-equality'
import { decodeProject } from '../project-codec'
import { editController, stepSnapshot } from '../editor/workspace-edit'
import { subscriptions } from '../editor/subscriptions'
import { saveScheduler } from '../editor/save-scheduler'
import { pendingUnload } from '../editor/pending-unload'
import { messageFor, type State } from '../session'
import { work } from '../rendering/worker-client'
import { api, ApiError, errorText, file, mapTwo, retry, stage, type CloudDetail, type CloudHead, type CloudSnapshot, type Credentials } from './api'

type CloudState = State & { projectLocked?: boolean; projectName: string; locked: boolean; conflict: boolean }
const initial: CloudState = {
  snapshot: null, sources: new Map(), rejected: [], available: false, storageError: '', notice: '', busy: false,
  importing: false, status: 'idle', projectName: '', locked: false, conflict: false,
}
let state = initial
const events = subscriptions()
export const subscribe = events.subscribe
export const getState = () => state
function update(delta: Partial<CloudState>) {
  state = { ...state, ...delta }
  events.publish()
}

let confirmed: CloudHead | null = null
let confirmedProject: Project | null = null
let credentials: Credentials | null = null
let lifetime = new AbortController()
let sourceMap = new Map<string, string>()
let version = 0
let storedVersion = 0
const edits = editController()
const delayedSave = saveScheduler(() => { void save() })
let writing: Promise<void> | null = null
type Pending = { version: number; expected: number; key: string; project: Project; projectName: string;
  sources: ReadonlyMap<string, Source>; body?: CloudSnapshot }
let pending: Pending | null = null
type ExportEvent = { projectId: string; revision: number; renderRevision: number; key: string }
const queuedExports = new Map<string, ExportEvent>()
let exportAuth: Credentials | null = null
let exportOwner: string | null = null
let exportLifetime = new AbortController()
let exportInFlight: AbortSignal | null = null
export const owner = () => credentials?.account.id
export const dirty = () => version !== storedVersion
const statusGuard = pendingUnload(dirty)

export function discard() {
  delayedSave.cancel()
  lifetime.abort()
  lifetime = new AbortController()
  sourceMap = new Map()
  confirmed = credentials = pending = writing = null
  edits.reset()
  confirmedProject = null
  version = storedVersion = 0
  statusGuard()
  update(initial)
  void work('release', null, undefined, 8).catch(() => {})
}

export function pause() {
  if (!confirmed) return
  lifetime.abort()
  delayedSave.cancel()
  writing = null
  update({ locked: true, importing: false, status: dirty() ? 'error' : 'saved' })
}

function failed(error: unknown) {
  if (error instanceof ApiError && (error.status === 401 || error.code === 'AccountChanged')) pause()
  else {
    const time = error instanceof ApiError && typeof error.data.updatedAt === 'string' ? new Date(error.data.updatedAt) : null
    const detail = time && Number.isFinite(time.getTime()) ? ` Последнее изменение на сервере — ${time.toLocaleString('ru')}.` : ''
    update({ status: 'error', projectLocked: error instanceof ApiError && error.code === 'ProjectLocked', storageError: errorText(error) + detail,
      conflict: error instanceof ApiError && (error.status === 412 || error.status === 404) })
  }
}

export async function open(id: string, auth: Credentials, signal: AbortSignal) {
  const head = await api<CloudDetail>(`/projects/${id}`, { signal }, auth)
  const ids = [...new Set(head.snapshot.frames.map(frame => frame.sourceId))]
  const sources = await mapTwo(ids, async (id, index) => {
    const ref = head.files.find(item => item.assetId === id && item.kind === 'source')
    if (!ref) throw Error('BrokenReferences')
    const blob = await file(ref.url, auth, signal)
    if (blob.size !== ref.bytes || blob.type !== ref.mime) throw Error('BrokenReferences')
    return [id, { id, draftId: head.projectId, rawWidth: ref.rawWidth, rawHeight: ref.rawHeight, width: ref.width,
      height: ref.height, byteLength: ref.bytes, mime: ref.mime, blob, sha256: ref.sha256,
      name: `Экран ${String(index + 1).padStart(2, '0')}.${ref.mime === 'image/png' ? 'png' : 'jpg'}` } satisfies Source] as const
  })
  signal.throwIfAborted()
  install(head, new Map(sources), auth)
}

export function install(head: CloudHead, sources: ReadonlyMap<string, Source>, auth: Credentials) {
  discard()
  credentials = auth
  confirmed = head
  sourceMap = new Map([...sources.keys()].map(id => [id, id]))
  const { schemaVersion, template, frames, series } = head.snapshot
  const project = decodeProject({ id: head.projectId, schemaVersion, template, frames, series }, head.projectId)
  confirmedProject = project
  update({ snapshot: { project, past: [], future: [] }, sources, projectName: head.snapshot.projectName, status: 'saved' })
}

export async function resume(auth: Credentials) {
  if (!confirmed || owner() !== auth.account.id) return
  credentials = auth
  if (lifetime.signal.aborted) lifetime = new AbortController()
  const signal = lifetime.signal
  update({ locked: false, projectLocked: false, storageError: '' })
  if (pending) await save(true)
  if (signal.aborted || state.conflict || !confirmed) return
  try {
    const head = await api<CloudDetail>(`/projects/${confirmed.projectId}`, { signal }, auth)
    if (confirmed.revision !== head.revision && dirty()) throw new ApiError(412, 'RevisionConflict')
    if (confirmed.revision !== head.revision) await open(head.projectId, auth, signal)
    else if (dirty()) await save(true)
    void deliverExport()
  } catch (error) { if (!signal.aborted) failed(error) }
}

function finishEdit() {
  if (!state.snapshot) return
  const completed = edits.finish(state.snapshot, state.sources)
  if (completed) update(completed)
}

function changed(delta: Partial<CloudState>, delayed: boolean) {
  version++
  update({ ...delta, status: state.conflict ? 'error' : 'changed', ...(state.conflict ? {} : { storageError: '' }) })
  statusGuard()
  if (delayed) {
    delayedSave.schedule()
  } else void save()
}

export async function command(action: Command, field?: string) {
  if (!state.snapshot || state.locked || state.busy || (state.importing && action.type !== 'format')) return false
  if (edits.needsFinish(field)) finishEdit()
  const previous = state.snapshot
  const next = edits.edit(previous, state.sources, action, field)
  if (!next) return false
  changed(next, Boolean(field))
  return true
}

export async function rename(projectName: string) {
  const name = projectName.trim()
  if (!name || name === state.projectName) return
  const signal = lifetime.signal
  while (!signal.aborted && dirty() && !state.locked && !state.conflict && state.status !== 'error') await save()
  signal.throwIfAborted()
  const current = confirmed
  const auth = credentials
  if (!current || !auth || dirty() || state.locked || state.busy || state.conflict) throw new ApiError(409, 'SaveFailed')
  try {
    const key = crypto.randomUUID()
    const saved = await retry(() => api<CloudHead>(`/projects/${current.projectId}`, {
      method: 'PATCH', body: { projectName: name }, key, revision: current.revision, signal,
    }, auth), signal)
    signal.throwIfAborted()
    confirmed = saved
    update({ projectName: saved.snapshot.projectName })
  } catch (error) {
    if (!signal.aborted && error instanceof ApiError && [401, 404, 412].includes(error.status)) failed(error)
    throw error
  }
}

export async function stepHistory(direction: 'past' | 'future') {
  if (state.locked || state.importing || !state.snapshot) return
  finishEdit()
  const next = stepSnapshot(state.snapshot, state.sources, direction)
  if (next) changed(next, false)
}

export async function importFiles(files: File[], target: ImportTarget = addTarget, retryId?: string) {
  const project = state.snapshot?.project
  if (!project || state.importing || state.locked || !files.length) return
  const signal = lifetime.signal
  track('import', project)
  update({ importing: true })
  try {
    const result = await prepareProjectImport(files, project, target, signal, messageFor,
      state.rejected, retryId, () => state.snapshot?.project)
    if (!result) return
    update({ importing: false, rejected: result.rejected })
    if (result.command && !signal.aborted) await command(result.command)
    if (!signal.aborted) track(result.command ? 'accepted' : 'rejected', project)
  } finally { if (!signal.aborted && state.importing) update({ importing: false }) }
}

export function discardRejected(id: string) { update({ rejected: state.rejected.filter(item => item.id !== id) }) }

export function save(retryFailed = false): Promise<void> {
  delayedSave.cancel()
  finishEdit()
  if (writing) return writing
  const auth = credentials
  const current = confirmed
  const project = state.snapshot?.project
  const signal = lifetime.signal
  if (!auth || !current || !project || !dirty() || state.locked || state.conflict ||
    (state.status === 'error' && !retryFailed)) return Promise.resolve()
  const job = pending ??= { version, expected: current.revision, key: crypto.randomUUID(), project,
    projectName: state.projectName, sources: state.sources }
  update({ status: 'saving', storageError: '' })
  const run = async () => {
    try {
      job.body ??= job.project === confirmedProject ? { ...current.snapshot, projectName: job.projectName } :
        await stage(job.project, job.sources, job.projectName,
          { scopeKind: 'project', scopeId: current.projectId }, auth, signal, sourceMap, undefined,
          confirmedProject && sameProjectValue(thumbnailComposition(confirmedProject), thumbnailComposition(job.project))
            ? current.snapshot.thumbnailAssetId : undefined)
      const saved = await retry(() => api<CloudHead>(`/projects/${current.projectId}/head`, {
        method: 'PUT', body: job.body, key: job.key, revision: job.expected, signal,
      }, auth), signal)
      if (signal.aborted) return
      confirmed = saved
      confirmedProject = job.project
      storedVersion = job.version
      pending = null
      update({ status: dirty() ? 'changed' : 'saved' })
      statusGuard()
    } catch (error) {
      if (!signal.aborted) {
        track('cloud_error', job.project)
        if (error instanceof ApiError && error.status === 422) pending = null
        if (error instanceof ApiError && error.code === 'AssetsNotReady') {
          job.body = undefined
          sourceMap.clear()
        }
        failed(error)
      }
    } finally {
      if (!signal.aborted) {
        writing = null
        if (state.status === 'changed') void save()
      }
    }
  }
  return writing = run()
}

export async function loadCurrent() {
  if (!credentials || !confirmed || state.locked) return false
  if (dirty() && !window.confirm('Открыть сохранённую версию и отказаться от правок в этой вкладке?')) return false
  try {
    await open(confirmed.projectId, credentials, lifetime.signal)
    return true
  } catch (error) { failed(error); return false }
}

export async function fork() {
  const auth = credentials
  const current = confirmed
  const project = state.snapshot?.project
  const signal = lifetime.signal
  if (!auth || !project || !current || state.locked || writing) return false
  const name = window.prompt('Название нового проекта', state.projectName + ' · копия')
  if (!name?.trim()) return false
  update({ busy: true })
  try {
    const intent = await api<{ forkId: string }>('/project-forks', { method: 'POST', key: crypto.randomUUID(),
      body: { projectName: name.trim(), originalId: current.projectId }, signal }, auth)
    const body = await stage(project, state.sources, name.trim(),
      { scopeKind: 'project-fork', scopeId: intent.forkId }, auth, signal)
    const result = await api<{ projectId: string }>(`/project-forks/${intent.forkId}/commit`,
      { method: 'POST', body, key: crypto.randomUUID(), signal }, auth)
    await open(result.projectId, auth, signal)
    return true
  } catch (error) { if (!signal.aborted) failed(error); return false }
  finally { if (!signal.aborted) update({ busy: false }) }
}

export async function leave() {
  while (dirty() && !state.locked && !state.conflict && state.status !== 'error') await save()
  if (dirty() && !window.confirm('Выйти из редактора и отказаться от несохранённых правок?')) return false
  discard()
  return true
}

export function downloaded(project: Project) {
  if (!confirmed || dirty() || state.locked || state.snapshot?.project !== project) return
  const { projectId, revision, renderRevision } = confirmed
  const prior = queuedExports.get(projectId)
  if (!prior || prior.renderRevision < renderRevision) {
    queuedExports.set(projectId, { projectId, revision, renderRevision, key: crypto.randomUUID() })
  }
  void deliverExport()
}

export function updateExportAccount(auth: Credentials | null, discard = false) {
  exportLifetime.abort()
  exportLifetime = new AbortController()
  if (discard || (auth && exportOwner && exportOwner !== auth.account.id)) queuedExports.clear()
  exportOwner = auth?.account.id ?? (discard ? null : exportOwner)
  exportAuth = auth
  void deliverExport()
}

async function deliverExport() {
  const auth = exportAuth
  const signal = exportLifetime.signal
  if (!auth || !queuedExports.size || exportInFlight === signal) return
  exportInFlight = signal
  try {
    while (queuedExports.size) {
      const [id, item] = queuedExports.entries().next().value!
      try {
        await api(`/projects/${id}/exports`, { method: 'POST', key: item.key,
          body: { revision: item.revision, renderRevision: item.renderRevision }, signal }, auth)
        if (!signal.aborted) window.dispatchEvent(new Event('skrinpak:export-mark'))
      } catch (error) {
        if (signal.aborted) return
        if (error instanceof ApiError && (error.status === 401 || error.code === 'AccountChanged')) {
          if (owner() === auth.account.id) pause()
          return
        }
        if (!(error instanceof ApiError) || (error.status !== 404 && error.code !== 'ExportRevisionUnavailable')) return
      }
      if (signal.aborted) return
      if (queuedExports.get(id) === item) queuedExports.delete(id)
    }
  } finally { if (exportInFlight === signal) exportInFlight = null }
}

window.addEventListener('online', () => { if (state.status === 'error' && !state.locked) void save(true); void deliverExport() })
