import { track } from './analytics'
import { messageFor } from './error-message'
import { addTarget, prepareProjectImport, type ImportTarget, type Rejected } from './editor/import-batch'
import { maxFrames, newProject, type Command, type Snapshot, type Source, type TemplateId } from './model'
import { compactSnapshot } from './project-history'
import { editController, stepSnapshot } from './editor/workspace-edit'
import { subscriptions } from './editor/subscriptions'
import { saveScheduler } from './editor/save-scheduler'
import { pendingUnload } from './editor/pending-unload'
import { acquireDraftLock, commitDraft, deleteDraft, loadDraft, readHead, sameHead, storageEvents, type Draft, type Head } from './storage'
import { work } from './rendering/worker-client'

export { messageFor } from './error-message'

export type { Rejected } from './editor/import-batch'
type Status = 'idle' | 'changed' | 'saving' | 'saved' | 'error'
export type State = {
  snapshot: Snapshot | null
  sources: ReadonlyMap<string, Source>
  rejected: Rejected[]
  available: boolean
  storageError: string
  notice: string
  busy: boolean
  importing: boolean
  status: Status
}
let state: State = {
  snapshot: null, sources: new Map(), rejected: [], available: false, storageError: '', notice: '',
  busy: false, importing: false, status: 'idle',
}
const events = subscriptions()
export const subscribe = events.subscribe
export const getState = () => state
function update(patch: Partial<State>) {
  state = { ...state, ...patch }
  events.publish()
}

let expected: Head | null = null
let release: (() => void) | null = null
let activeWrite: Promise<void> | null = null
let importRequest: AbortController | null = null
const edits = editController()
const delayedSave = saveScheduler(() => { void save() })
let revision = 0
let savedRevision = 0
let exiting = false
let versionBlocked = false
let writeConflict = false
let persistAsked = false
function unlock() {
  release?.()
  release = null
}
const changesPending = () => revision !== savedRevision
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('skrinpak:draft') : null
const updateUnload = pendingUnload(changesPending)

function install(draft: Draft | null) {
  expected = draft?.head ?? null
  revision = savedRevision = 0
  edits.reset()
  writeConflict = false
  updateUnload()
  update({
    snapshot: draft?.snapshot ?? null, sources: draft?.sources ?? new Map(), available: Boolean(draft),
    rejected: [], status: draft ? 'saved' : 'idle', storageError: '',
    notice: draft?.historyLost ? 'История повреждена. Восстановлена текущая серия.' : '',
  })
}

export async function refreshAvailability() {
  if (release || exiting) return
  try {
    const head = await readHead()
    if (!release && !exiting) {
      const deleted = state.available && !head && !state.snapshot
      update({ available: Boolean(head), storageError: '', notice: deleted ? '' : state.notice })
    }
  } catch {
    if (!release) update({ storageError: 'Хранилище недоступно. Повторите открытие черновика.' })
  }
}

export async function removeDraft() {
  if (!state.available || state.busy || state.importing || exiting || release || versionBlocked) return
  update({ busy: true, notice: '', storageError: '' })
  try {
    if (!(await lock('Закройте редактор в другой вкладке перед удалением черновика.'))) return
    const head = await readHead()
    if (head) {
      if (!window.confirm('Удалить черновик с этого устройства? Скриншоты и история изменений будут удалены. Отменить это действие нельзя.')) return
      await deleteDraft(head)
      channel?.postMessage(null)
    }
    install(null)
  } catch (error) {
    update({ storageError: messageFor(error) })
  } finally {
    unlock()
    update({ busy: false })
  }
}

export async function restore() {
  if (state.busy || state.importing || exiting) return false
  if (changesPending() && !window.confirm('Перечитать черновик и потерять несохранённые изменения?')) return false
  try {
    if (activeWrite) await activeWrite
    install(await loadDraft())
    return Boolean(state.snapshot)
  } catch (error) {
    update({ storageError: messageFor(error) })
    return false
  }
}

async function lock(busyNotice = 'Черновик редактируется в другой вкладке.') {
  if (versionBlocked || exiting) return false
  if (release) return true
  try {
    release = await acquireDraftLock()
    if (!release) {
      update({ notice: busyNotice })
      return false
    }
    update({ notice: '' })
    return true
  } catch {
    update({ notice: 'Для редактирования нужен доступ к Web Locks. Откройте «СкринПак» в поддерживаемом браузере.' })
    return false
  }
}

export async function start(template: TemplateId) {
  if (state.busy || state.importing || exiting) return false
  const hadLock = Boolean(release)
  update({ busy: true })
  let started = false
  try {
    if (!(await lock())) return false
    if (activeWrite) await activeWrite
    const head = await readHead()
    if ((head || changesPending()) &&
      !window.confirm('Начать новый проект? Сохранённый черновик будет заменён после записи первого файла.')) return false
    const snapshot = { project: newProject(template), past: [], future: [] }
    const sources = new Map<string, Source>()
    expected = head
    revision = savedRevision = 0
    edits.reset()
    writeConflict = false
    updateUnload()
    update({
      snapshot, sources,
      status: 'idle', storageError: '', rejected: [], notice: '', available: Boolean(expected),
    })
    started = true
    return true
  } catch (error) {
    update({ storageError: messageFor(error) })
    return false
  } finally {
    if (!started && !hadLock) unlock()
    update({ busy: false })
  }
}

async function editing(explicit = false) {
  if (versionBlocked || exiting || state.busy) return false
  if (release) return true
  update({ busy: true })
  try {
    if (!(await lock())) return false
    const draft = await loadDraft()
    if (!draft && expected) {
      unlock()
      update({ available: false, notice: 'Черновик удалён. Вернитесь на главную, чтобы создать новую серию.' })
      return false
    }
    if (!sameHead(expected, draft?.head) || explicit) {
      install(draft)
      update({ notice: draft && !explicit ? 'Загружена актуальная ревизия. Повторите действие.' : state.notice })
      return explicit
    }
    return true
  } catch (error) {
    unlock()
    update({ storageError: messageFor(error) })
    return false
  } finally {
    update({ busy: false })
  }
}

export const takeEditing = () => editing(true)

export function flushGroup() {
  delayedSave.cancel()
  if (!state.snapshot) return
  const completed = edits.finish(state.snapshot, state.sources)
  if (completed) update(completed)
}

export function save(retry = false): Promise<void> {
  flushGroup()
  if (activeWrite) return activeWrite
  const snapshot = state.snapshot
  if (versionBlocked || writeConflict || (!retry && state.status === 'error') ||
    !release || !snapshot || !changesPending() ||
    (expected?.draftId !== snapshot.project.id && !snapshot.project.frames.length)) return Promise.resolve()
  const stamp = revision
  const sources = state.sources
  update({ status: 'saving', storageError: '' })
  activeWrite = commitDraft(expected, snapshot, sources).then(head => {
    expected = head
    savedRevision = stamp
    updateUnload()
    update({ available: true, status: changesPending() ? 'changed' : 'saved' })
    channel?.postMessage(head)
    if (!persistAsked) {
      persistAsked = true
      try {
        if (!localStorage.getItem('skrinpak:persist-requested')) {
          localStorage.setItem('skrinpak:persist-requested', '1')
          void navigator.storage?.persist?.().catch(() => {})
        }
      } catch { /* Persistence is optional when storage settings disallow it. */ }
    }
  }).catch((error: unknown) => {
    const storageError = error instanceof DOMException && error.name === 'QuotaExceededError'
      ? 'Хранилище заполнено. Освободите место или очистите историю.' :
      error instanceof Error && ['HeadConflict', 'UnsupportedVersion'].includes(error.message)
        ? messageFor(error) : 'Запись прервалась. Предыдущая ревизия осталась в хранилище.'
    if (error instanceof Error && ['HeadConflict', 'UnsupportedVersion'].includes(error.message)) writeConflict = true
    track('local_error', snapshot.project)
    update({ status: 'error', storageError })
  }).finally(() => {
    activeWrite = null
    if (!edits.hasPending() && revision !== stamp && state.status === 'changed') void save()
  })
  return activeWrite
}

function changed(patch: Partial<State>, delayed: boolean) {
  revision++
  update({ ...patch, status: writeConflict ? 'error' : 'changed' })
  updateUnload()
  if (delayed) {
    delayedSave.schedule()
  } else void save()
}

export async function command(action: Command, field?: string) {
  if (!(await editing()) || !state.snapshot || (state.importing && action.type !== 'format')) return false
  return applyCommand(action, field)
}

function applyCommand(action: Command, field?: string) {
  if (!state.snapshot) return false
  // An empty, unsaved upload has no draft to update or record in undo history.
  if (action.type === 'template' && state.status === 'idle' && !state.snapshot.project.frames.length) {
    if (action.base !== state.snapshot.project) return false
    const project = { ...newProject(action.id), id: action.base.id }
    update({ snapshot: { project, past: [], future: [] } })
    return true
  }
  if (edits.needsFinish(field)) flushGroup()
  const previous = state.snapshot
  const next = edits.edit(previous, state.sources, action, field)
  if (!next) return false
  const rejected = action.type === 'remove' ? state.rejected.filter(item =>
    item.target.kind !== 'replace' || item.target.frameId !== action.id) : state.rejected
  changed({ ...next, rejected }, Boolean(field))
  return true
}

export async function stepHistory(direction: 'past' | 'future') {
  if (!(await editing()) || !state.snapshot || state.importing) return
  flushGroup()
  const next = stepSnapshot(state.snapshot, state.sources, direction)
  if (next) changed(next, false)
}

export async function clearHistory() {
  if (!release || !state.snapshot || !window.confirm('Удалить историю отмены и повтора?')) return
  flushGroup()
  changed(compactSnapshot({ project: state.snapshot.project, past: [], future: [] }, state.sources), false)
}

export async function importFiles(files: File[], target: ImportTarget = addTarget, retryId?: string) {
  if (!files.length || state.importing || !(await editing()) || !state.snapshot || state.importing) return
  const starting = state.snapshot.project
  track('import', starting)
  const controller = new AbortController()
  importRequest = controller
  update({ importing: true })
  try {
    const result = await prepareProjectImport(files, starting, target, controller.signal, messageFor,
      state.rejected, retryId, () => state.snapshot?.project)
    if (result) {
      if (result.command) applyCommand(result.command)
      track(result.command ? 'accepted' : 'rejected', starting)
      update({ rejected: result.rejected })
    }
  } finally {
    importRequest = null
    update({ importing: false })
  }
}

export function discardRejected(id: string) {
  update({ rejected: state.rejected.filter(item => item.id !== id) })
}

export async function leave() {
  if (exiting) return false
  exiting = true
  try {
    importRequest?.abort()
    flushGroup()
    if (activeWrite) await activeWrite
    if (changesPending() && state.status !== 'error') await save()
    if (changesPending() && !window.confirm('Выйти из проекта и потерять несохранённые изменения?')) return false
    revision = savedRevision
    updateUnload()
    unlock()
    update({ snapshot: null, sources: new Map(), rejected: [], status: 'idle', notice: '', storageError: '' })
    void work('release', null, undefined, -10).catch(() => {})
    return true
  } finally {
    exiting = false
    void refreshAvailability()
  }
}

window.addEventListener('focus', refreshAvailability)
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.status !== 'error') void save()
})
channel?.addEventListener('message', refreshAvailability)
storageEvents.addEventListener('blocked', () => update({ storageError: 'Обновление хранилища ожидает закрытия других вкладок приложения «СкринПак».' }))
storageEvents.addEventListener('versionchange', () => {
  versionBlocked = true
  update({ status: 'error', storageError: 'Версия хранилища изменилась. Перезагрузите страницу.' })
})
