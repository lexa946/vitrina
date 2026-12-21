import type { State } from './session-state'
import * as guest from '../session'
import * as cloud from '../cabinet/session'
import { editController, stepSnapshot } from './workspace-edit'
import type { Command, Project, Source } from '../model'
import type { ImportTarget } from './import-batch'
import { subscriptions } from './subscriptions'

let demo: State | undefined
const edits = editController()

export function openDemo(project: Project, sources: ReadonlyMap<string, Source>) {
  edits.reset()
  demo = {
    snapshot: { project, past: [], future: [] }, sources, rejected: [], available: false,
    storageError: '', notice: '', busy: false, importing: false, status: 'idle',
  }
  publish()
}

export function closeDemo() {
  edits.reset()
  demo = undefined
  publish()
}

function finishDemoEdit() {
  if (!demo?.snapshot) return
  const next = edits.finish(demo.snapshot, demo.sources)
  if (next) {
    demo = { ...demo, ...next, status: 'idle' }
    publish()
  }
}

let mode: 'guest' | 'cloud' = 'guest'
const events = subscriptions()
const publish = events.publish
guest.subscribe(() => { if (mode === 'guest') publish() })
cloud.subscribe(() => { if (mode === 'cloud') publish() })

export function activate(next: typeof mode) { mode = next; publish() }
export const isCloud = () => mode === 'cloud'
export const getState = (): State => demo ?? active().getState()
export const subscribe = events.subscribe
const active = () => mode === 'guest' ? guest : cloud
export { messageFor } from '../error-message'
export const refreshAvailability = guest.refreshAvailability
export const takeEditing = guest.takeEditing
export const clearHistory = guest.clearHistory
export const start = guest.start
export const removeDraft = guest.removeDraft
export const hasGuestDraft = () => guest.getState().available
export const restore = () => mode === 'guest' ? guest.restore() : cloud.loadCurrent()
export const save = (retry?: boolean) => demo ? Promise.resolve(finishDemoEdit()) : active().save(retry)
export const command = (action: Command, field?: string) => {
  if (!demo?.snapshot) return active().command(action, field)
  if (edits.needsFinish(field)) finishDemoEdit()
  const next = edits.edit(demo.snapshot, demo.sources, action, field)
  if (next) {
    demo = { ...demo, ...next, status: field ? 'changed' : 'idle' }
    publish()
  }
  return Promise.resolve(Boolean(next))
}
export const changeFrameText = (id: string, field: 'title' | 'sideText', value: string) =>
  command({ type: 'text', id, field, value }, `${field}:${id}`)
export const changeZoneText = (zone: number, value: string) => command({ type: 'v3Text', zone, value }, `v3-text:${zone}`)
export const stepHistory = (direction: 'past' | 'future') => {
  if (!demo?.snapshot) return active().stepHistory(direction)
  finishDemoEdit()
  const next = stepSnapshot(demo.snapshot, demo.sources, direction)
  if (next) {
    demo = { ...demo, ...next }
    publish()
  }
  return Promise.resolve()
}
export const importFiles = (files: File[], target?: ImportTarget, retryId?: string) => active().importFiles(files, target, retryId)
export const discardRejected = (id: string) => active().discardRejected(id)
export const leave = () => active().leave()
export type { Rejected } from './import-batch'
