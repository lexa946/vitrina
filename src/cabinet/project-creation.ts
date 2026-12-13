import { useRef, useState } from 'react'
import type { Project, Source } from '../model'
import { api, ApiError, retry, stage, type CloudHead, type CloudSnapshot, type Credentials } from './api'

type Creation = { creationId: string; projectId: string | null }
type Pending = { account: string; id: string }
type Attempt = {
  account: string
  name: string
  files: readonly Source[]
  project: Project
  key: string
  commitKey: string
  staged?: CloudSnapshot
}
type CreationResult = { head: CloudHead } | { projectId: string }
const storageKey = 'skrinpak:pending-creation'

function storedCreation(): Pending | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? 'null') as Pending | null
    return typeof value?.account === 'string' && typeof value.id === 'string' ? value : null
  } catch { return null }
}

function storeCreation(value?: Pending) {
  try {
    if (value) sessionStorage.setItem(storageKey, JSON.stringify(value))
    else sessionStorage.removeItem(storageKey)
  } catch { /* The current tab can still retry with its operation key. */ }
}

function clearCreation(pending: Pending) {
  const saved = storedCreation()
  if (saved?.account === pending.account && saved.id === pending.id) storeCreation()
}

async function publish(attempt: Attempt, auth: Credentials, signal: AbortSignal) {
  const { name, project, files, key, commitKey } = attempt
  const intent = await retry(() => api<Creation>('/project-creations', { method: 'POST', key,
    body: { projectName: name, template: project.template }, signal }, auth), signal)
  signal.throwIfAborted()
  const pending = { account: auth.account.id, id: intent.creationId }
  storeCreation(pending)
  const path = `/project-creations/${intent.creationId}`
  let { projectId } = await api<Creation>(path, { signal }, auth)
  signal.throwIfAborted()
  if (!projectId) {
    if (!attempt.staged) {
      const staged = await stage(project, new Map(files.map(source => [source.id, source])), name,
        { scopeKind: 'project-creation', scopeId: intent.creationId }, auth, signal)
      signal.throwIfAborted()
      attempt.staged = staged
    }
    const result = await retry(() => api<Creation>(`${path}/commit`,
      { method: 'POST', body: attempt.staged, key: commitKey, signal }, auth), signal)
    projectId = result.projectId
  }
  signal.throwIfAborted()
  if (!projectId) throw Error('CreationUnavailable')
  return { projectId, pending }
}

export function useProjectCreation() {
  const attempt = useRef<Attempt | undefined>(undefined)
  const running = useRef<AbortSignal | undefined>(undefined)
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState('')

  function accountChanged(account?: string) {
    const previous = attempt.current
    if (account ? previous?.account !== account : !previous?.files.length) attempt.current = undefined
    if (account) {
      const pending = storedCreation()
      if (pending && pending.account !== account) clearCreation(pending)
    }
    running.current = undefined
    setCreating(false)
    setNotice('')
    return { hasFiles: Boolean(attempt.current?.files.length), discardedFiles: Boolean(previous?.files.length && !attempt.current) }
  }

  function reset() {
    accountChanged()
    attempt.current = undefined
    storeCreation()
  }

  async function recover(auth: Credentials, signal: AbortSignal, open: (id: string, signal: AbortSignal) => Promise<void>) {
    const pending = storedCreation()
    if (signal.aborted || pending?.account !== auth.account.id) return
    try {
      const result = await api<Creation>(`/project-creations/${pending.id}`, { signal }, auth)
      if (signal.aborted) return
      if (result.projectId) {
        await open(result.projectId, signal)
        if (!signal.aborted) clearCreation(pending)
      } else setNotice('Незавершённый проект не опубликован. Выберите исходники снова, чтобы начать создание.')
    } catch { /* The projects list remains available when recovery cannot reach the API. */ }
  }

  async function create(
    name: string, project: Project, files: readonly Source[], auth: Credentials, signal: AbortSignal,
    apply: (result: CreationResult, signal: AbortSignal) => Promise<void>,
  ) {
    if (signal.aborted || (running.current && !running.current.aborted)) return
    running.current = signal
    setCreating(true)
    if (attempt.current?.project.template.id !== project.template.id || attempt.current.name !== name ||
      attempt.current.files !== files || attempt.current.account !== auth.account.id ||
      attempt.current.project.series.v3 !== project.series.v3) {
      attempt.current = { project, name, key: crypto.randomUUID(), account: auth.account.id, files, commitKey: crypto.randomUUID() }
    }
    const current = attempt.current
    try {
      if (files.length) {
        const { projectId, pending } = await publish(current, auth, signal)
        signal.throwIfAborted()
        await apply({ projectId }, signal)
        signal.throwIfAborted()
        clearCreation(pending)
      } else {
        const head = await api<CloudHead>('/projects', { method: 'POST', key: current.key,
          body: { projectName: name, template: current.project.template }, signal }, auth)
        signal.throwIfAborted()
        await apply({ head }, signal)
        signal.throwIfAborted()
      }
      attempt.current = undefined
      setNotice('')
    } catch (error) {
      if (!signal.aborted && error instanceof ApiError && error.code === 'AssetsNotReady') current.staged = undefined
      throw error
    } finally {
      if (running.current === signal) {
        running.current = undefined
        setCreating(false)
      }
    }
  }

  return { create, recover, reset, accountChanged, creating, notice, dismissNotice: () => setNotice(''),
    pending: (account: string) => {
      const current = attempt.current
      if (current?.account !== account) return
      return { name: current.name, template: current.project.template.id, hasFiles: current.files.length > 0 }
    } }
}
