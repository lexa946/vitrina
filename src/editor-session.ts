import * as guest from './session'
import * as cloud from './cabinet/session'
import type { Command, Source } from './model'
import type { TemplateId } from './model'

let mode: 'guest' | 'cloud' = 'guest'
const listeners = new Set<() => void>()
const publish = () => { for (const listener of listeners) listener() }
guest.subscribe(() => { if (mode === 'guest') publish() })
cloud.subscribe(() => { if (mode === 'cloud') publish() })

export function activate(next: typeof mode) { mode = next; publish() }
export const isCloud = () => mode === 'cloud'
export const getState = (): guest.State => active().getState()
export const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const active = () => mode === 'guest' ? guest : cloud
export const messageFor = guest.messageFor
export const refreshAvailability = guest.refreshAvailability
export const takeEditing = guest.takeEditing
export const clearHistory = guest.clearHistory
export const start = (template: TemplateId, accepted?: readonly Source[]) => guest.start(template, accepted)
export const restore = () => mode === 'guest' ? guest.restore() : cloud.loadCurrent()
export const save = (retry?: boolean) => active().save(retry)
export const command = (action: Command, field?: string) => active().command(action, field)
export const stepHistory = (direction: 'past' | 'future') => active().stepHistory(direction)
export const importFiles = (files: File[], frame?: string, rejected?: string) => active().importFiles(files, frame, rejected)
export const discardRejected = (id: string) => active().discardRejected(id)
export const leave = () => active().leave()
export type Rejected = guest.Rejected
