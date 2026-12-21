import { api, ApiError, type Credentials } from './api'

type ExportEvent = { projectId: string; revision: number; renderRevision: number; key: string }
export function exportDelivery(onExpired: (account: string) => void) {
  const queuedExports = new Map<string, ExportEvent>()
  let exportAuth: Credentials | null = null
  let exportOwner: string | null = null
  let exportLifetime = new AbortController()
  let exportInFlight: AbortSignal | null = null
  function enqueue({projectId, revision, renderRevision}: Omit<ExportEvent, "key">) {
    const prior = queuedExports.get(projectId)
    if (!prior || prior.renderRevision < renderRevision) {
      queuedExports.set(projectId, { projectId, revision, renderRevision, key: crypto.randomUUID() })
    }
    void deliverExport()
  }

  function updateExportAccount(auth: Credentials | null, discard = false) {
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
            onExpired(auth.account.id)
            return
          }
          if (!(error instanceof ApiError) || (error.status !== 404 && error.code !== 'ExportRevisionUnavailable')) return
        }
        if (signal.aborted) return
        if (queuedExports.get(id) === item) queuedExports.delete(id)
      }
    } finally { if (exportInFlight === signal) exportInFlight = null }
  }
  return { enqueue, updateExportAccount, deliverExport }
}
