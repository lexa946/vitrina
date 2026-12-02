import { apply, maxFrames, newProject, references, trimHistory, undoRedo, type Command, type Snapshot, type Source, type TemplateId } from './model'
import { acquireDraftLock, commitDraft, loadDraft, readHead, sameHead, storageEvents, type Draft, type Head } from './storage'
import { work } from './worker-client'

export type Rejected = { id: string; name: string; reason: string; frameId?: string }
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
const listeners = new Set<() => void>()
export const subscribe = (callback: () => void) => {
  listeners.add(callback)
  return () => { listeners.delete(callback) }
}
export const getState = () => state
function update(patch: Partial<State>) {
  state = { ...state, ...patch }
  for (const listener of listeners) listener()
}

let expected: Head | null = null
let release: (() => void) | null = null
let activeWrite: Promise<void> | null = null
let importRequest: AbortController | null = null
let group: { field: string; previous: Snapshot } | null = null
let timer = 0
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
const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('vitrina:draft') : null
const unload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
const updateUnload = () => {
  window.removeEventListener('beforeunload', unload)
  if (changesPending()) window.addEventListener('beforeunload', unload)
}

export const messageFor = (error: unknown) => {
  const code = error instanceof Error ? error.message : ''
  switch (code) {
    case 'UnsupportedFormat': return 'Поддерживаются только PNG и JPEG.'
    case 'InputBytes': return 'Файл превышает 12 000 000 байт.'
    case 'InputDimensions': return 'Изображение превышает 16 Мп или 8192 px по одной из сторон.'
    case 'OrientationFailed': return 'Не удалось нормализовать ориентацию файла.'
    case 'DecodeFailed': return 'Файл повреждён или не читается.'
    case 'SeriesFull': return 'В серии может быть максимум 10 кадров.'
    case 'UnsupportedVersion': return 'Для открытия черновика нужна совместимая версия Витрины.'
    case 'BrokenReferences': return 'Не удалось восстановить исходники черновика.'
    case 'HeadConflict': return 'Сохранённая серия обновилась. Перечитайте черновик.'
    case 'FontUnavailable': return 'Не удалось загрузить шрифт кадра.'
    case 'AssetUnavailable': return 'Не удалось загрузить слой шаблона.'
    case 'TemplateUnavailable': return 'Шаблон пока недоступен.'
    case 'WorkerFailed': return 'Обработка изображения прервалась. Повторите попытку.'
    default: return 'Операцию не удалось завершить. Повторите попытку.'
  }
}

function install(draft: Draft | null) {
  expected = draft?.head ?? null
  revision = savedRevision = 0
  group = null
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
    if (!release && !exiting) update({ available: Boolean(head), storageError: '' })
  } catch {
    if (!release) update({ storageError: 'Хранилище недоступно. Повторите открытие черновика.' })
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

async function lock() {
  if (versionBlocked || exiting) return false
  if (release) return true
  try {
    release = await acquireDraftLock()
    if (!release) {
      update({ notice: 'Черновик редактируется в другой вкладке.' })
      return false
    }
    update({ notice: '' })
    return true
  } catch {
    update({ notice: 'Для редактирования нужен доступ к Web Locks. Откройте Витрину в поддерживаемом браузере.' })
    return false
  }
}

export async function start(template: TemplateId, accepted: readonly Source[] = []) {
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
    const blank = newProject(template)
    const files = accepted.map(source => ({ ...source, draftId: blank.id }))
    const snapshot = { project: apply(blank, { type: 'add', sources: files }), past: [], future: [] }
    const sources = new Map(files.map(source => [source.id, source]))
    expected = files.length ? await commitDraft(head, snapshot, sources) : head
    revision = savedRevision = 0
    group = null
    writeConflict = false
    updateUnload()
    update({
      snapshot, sources,
      status: files.length ? 'saved' : 'idle', storageError: '', rejected: [], notice: '', available: Boolean(expected),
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

function clean(snapshot: Snapshot, sources: ReadonlyMap<string, Source>) {
  const next = trimHistory(snapshot, sources)
  const live = references([next.project, ...next.past, ...next.future])
  return { snapshot: next, sources: new Map([...sources].filter(([id]) => live.has(id))) }
}

export function flushGroup() {
  window.clearTimeout(timer)
  if (!group || !state.snapshot) return
  const { previous } = group
  group = null
  const current = state.snapshot
  if (JSON.stringify({ ...previous.project, series: { ...previous.project.series, exportFormat: current.project.series.exportFormat } }) ===
    JSON.stringify(current.project)) {
    update({ snapshot: { ...current, past: previous.past, future: previous.future } })
    return
  }
  update(clean({ ...current, past: [...previous.past, previous.project], future: [] }, state.sources))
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
        if (!localStorage.getItem('vitrina:persist-requested')) {
          localStorage.setItem('vitrina:persist-requested', '1')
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
    update({ status: 'error', storageError })
  }).finally(() => {
    activeWrite = null
    if (!group && revision !== stamp && state.status === 'changed') void save()
  })
  return activeWrite
}

function changed(patch: Partial<State>, delayed: boolean) {
  revision++
  update({ ...patch, status: writeConflict ? 'error' : 'changed' })
  updateUnload()
  if (delayed) {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => { void save() }, 500)
  } else void save()
}

export async function command(action: Command, field?: string) {
  if (!(await editing()) || !state.snapshot || (state.importing && action.type !== 'format')) return false
  return applyCommand(action, field)
}

function applyCommand(action: Command, field?: string) {
  if (!state.snapshot) return false
  if (group && group.field !== field) flushGroup()
  const previous = state.snapshot
  const project = apply(previous.project, action)
  if (project === previous.project) return false
  const sources = new Map(state.sources)
  if (action.type === 'add') for (const source of action.sources) sources.set(source.id, source)
  if (action.type === 'replace') sources.set(action.source.id, action.source)
  if (field) {
    group ??= { field, previous }
    changed({ snapshot: { ...previous, project }, sources }, true)
  } else {
    const next = action.type === 'format' ? { ...previous, project } :
      { project, past: [...previous.past, previous.project], future: [] }
    const rejected = action.type === 'remove' ? state.rejected.filter(item => item.frameId !== action.id) : state.rejected
    changed({ ...clean(next, sources), rejected }, false)
  }
  return true
}

export async function stepHistory(direction: 'past' | 'future') {
  if (!(await editing()) || !state.snapshot || state.importing) return
  flushGroup()
  const next = undoRedo(state.snapshot, direction)
  if (next !== state.snapshot) changed(clean(next, state.sources), false)
}

export async function clearHistory() {
  if (!release || !state.snapshot || !window.confirm('Удалить историю отмены и повтора?')) return
  flushGroup()
  changed(clean({ project: state.snapshot.project, past: [], future: [] }, state.sources), false)
}

export async function importFiles(files: File[], frameId?: string, rejectedId?: string) {
  if (!files.length || state.importing || !(await editing()) || !state.snapshot || state.importing) return
  const starting = state.snapshot.project
  if (frameId && !starting.frames.some(frame => frame.id === frameId)) return
  const controller = new AbortController()
  importRequest = controller
  const capacity = frameId ? 1 : maxFrames - starting.frames.length
  const accepted: Source[] = []
  const rejected: Rejected[] = state.rejected.filter(item => item.id !== rejectedId &&
    !(frameId && item.frameId === frameId))
  update({ importing: true })
  try {
    for (const file of files) {
      if (controller.signal.aborted) return
      try {
        if (accepted.length >= capacity) throw Error('SeriesFull')
        accepted.push(await work('import', { file, draftId: starting.id }, controller.signal, 2))
      } catch (error) {
        if (controller.signal.aborted) return
        rejected.push({ id: crypto.randomUUID(), name: file.name, reason: messageFor(error), frameId })
      }
    }
    if (!controller.signal.aborted && state.snapshot?.project.id === starting.id) {
      if (frameId && accepted[0]) applyCommand({ type: 'replace', id: frameId, source: accepted[0] })
      else if (!frameId && accepted.length) applyCommand({ type: 'add', sources: accepted })
      update({ rejected })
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
storageEvents.addEventListener('blocked', () => update({ storageError: 'Обновление хранилища ожидает закрытия других вкладок Витрины.' }))
storageEvents.addEventListener('versionchange', () => {
  versionBlocked = true
  update({ status: 'error', storageError: 'Версия хранилища изменилась. Перезагрузите Витрину.' })
})
