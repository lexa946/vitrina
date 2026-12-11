import * as guest from '../session'
import * as cloud from '../cabinet/session'
import type { Command, Source } from '../model'
import type { TemplateId, SeriesCompositionSettings } from '../model'
import type { ImportTarget } from './import-batch'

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
export const start = (template: TemplateId, accepted?: readonly Source[], v3?: SeriesCompositionSettings) => guest.start(template, accepted, v3)
export const restore = () => mode === 'guest' ? guest.restore() : cloud.loadCurrent()
export const save = (retry?: boolean) => active().save(retry)
export const command = (action: Command, field?: string) => active().command(action, field)
export const changeFrameText = (id: string, field: 'title' | 'sideText', value: string) =>
  command({ type: 'text', id, field, value }, `${field}:${id}`)
export const changeZoneText = (zone: number, value: string) => command({ type: 'v3Text', zone, value }, `v3-text:${zone}`)
export const stepHistory = (direction: 'past' | 'future') => active().stepHistory(direction)
export const importFiles = (files: File[], target?: ImportTarget, retryId?: string) => active().importFiles(files, target, retryId)
export const discardRejected = (id: string) => active().discardRejected(id)
export const leave = () => active().leave()
export type Rejected = guest.Rejected
