import type { Project } from './project-types'
import type { pageEvents, seriesEvents } from './analytics-events'

type Page = typeof pageEvents[number]
type Step = typeof seriesEvents[number]
const enabled = import.meta.env.VITE_CABINET_ENABLED === '1' ||
  (import.meta.env.DEV && import.meta.env.VITE_CABINET_TEST === '1')
let started = false
let queue = Promise.resolve()
const prefix = 'skrinpak:metrics:'
function seriesKey(id:string) {
  const name = prefix+id
  let key = localStorage.getItem(name)
  if (!key) {
    key = crypto.randomUUID()
    localStorage.setItem(name,key)
  }
  return key
}
export function transferMetrics(from:string,to:string) {
  if (!enabled) return
  try { localStorage.setItem(prefix+to,seriesKey(from)) } catch { /* Optional storage */ }
}
async function post(path:string, body?:object) {
  const res = await fetch('/api/v1/analytics/'+path, {
    method:'POST', credentials:'same-origin', referrerPolicy:'no-referrer', keepalive:true,
    headers: { 'X-Skrinpak-Metrics':'1', ...(body ? {'Content-Type':'application/json'} : {}) },
    body:body && JSON.stringify(body), signal: AbortSignal.timeout(5000),
  })
  return res.ok
}
export function track(kind:Page):void
export function track(kind:Step,project:Project):void
export function track(kind:Page|Step,project?:Project) {
  if (!enabled) return
  const series = project?.id
  const template = project?.template.id
  queue = queue.then(async () => {
    if (!started) started = await post('start')
    if (started) started = await post('events', { id:crypto.randomUUID(), kind,
      ...(series ? { series:seriesKey(series), template } : {}) })
  }).catch(() => { /* Never interrupt the editor or log user data. */ })
}
