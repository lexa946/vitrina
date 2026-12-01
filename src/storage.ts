import { openDB, type DBSchema } from 'idb'
import { validCrop } from './crop'
import { maxFrames, references, type Project, type Snapshot, type Source } from './model'

export type Head = { draftId: string; revision: number }
type Record = Snapshot & Head & { schemaVersion: 1; savedAt: number }
interface Schema extends DBSchema {
  drafts: { key: 'active'; value: Record }
  sources: { key: string; value: Source; indexes: { draftId: string } }
}
export type Draft = { head: Head; snapshot: Snapshot; sources: Map<string, Source>; historyLost: boolean }

let connection: ReturnType<typeof openDB<Schema>> | undefined
export const storageEvents = new EventTarget()

function database() {
  if (!connection) {
    const opened = openDB<Schema>('vitrina', 1, {
      upgrade(db) {
        db.createObjectStore('drafts')
        db.createObjectStore('sources', { keyPath: 'id' }).createIndex('draftId', 'draftId')
      },
      blocked() {
        storageEvents.dispatchEvent(new Event('blocked'))
      },
      blocking() {
        void opened.then(db => db.close())
        storageEvents.dispatchEvent(new Event('versionchange'))
      },
      terminated() {
        connection = undefined
      },
    })
    connection = opened
    void opened.catch(() => { if (connection === opened) connection = undefined })
  }
  return connection
}

export function sameHead(a: Head | null | undefined, b: Head | null | undefined) {
  return a?.draftId === b?.draftId && a?.revision === b?.revision
}

function validateProject(project: Project, id: string) {
  if (project?.schemaVersion !== 1 || project.template?.version !== 1 ||
    !['clean', 'offset', 'detail'].includes(project.template.id)) throw Error('UnsupportedVersion')
  const hex = (color: string) => /^#[0-9a-f]{6}$/i.test(color)
  const gradient = project.series?.gradientOverride
  if (project.id !== id || !Array.isArray(project.frames) ||
    project.frames.length > maxFrames || new Set(project.frames.map(frame => frame.id)).size !== project.frames.length ||
    typeof project.series?.appName !== 'string' || !['png', 'jpg'].includes(project.series.exportFormat) ||
    (gradient !== null && (!gradient || !hex(gradient.first) || !hex(gradient.last))) ||
    project.frames.some(frame => !frame.id || !frame.sourceId || typeof frame.title !== 'string' ||
      (frame.sideText !== undefined && typeof frame.sideText !== 'string'))) {
    throw Error('BrokenReferences')
  }
}

function headOf(record: Record | undefined): Head | null {
  return record ? { draftId: record.draftId, revision: record.revision } : null
}

export async function readHead() {
  return headOf(await (await database()).get('drafts', 'active'))
}

export async function loadDraft(): Promise<Draft | null> {
  const db = await database()
  const tx = db.transaction(['drafts', 'sources'])
  const record = await tx.objectStore('drafts').get('active')
  if (!record) return null
  const { project, past, future, draftId, schemaVersion } = record
  if (schemaVersion !== 1) throw Error('UnsupportedVersion')
  validateProject(project, draftId)
  const list = await tx.objectStore('sources').index('draftId').getAll(draftId)
  await tx.done
  const sources = new Map(list.map(source => [source.id, source]))
  const hasSources = (projects: Project[]) => [...references(projects)].every(id => {
    const source = sources.get(id)
    return source?.blob instanceof Blob && source.blob.size === source.byteLength &&
      source.width > 0 && source.height > 0
  }) && projects.every(({ frames }) => frames.every(frame => frame.detail?.sourceId !== frame.sourceId ||
    (Boolean(frame.detail.rect) && validCrop(frame.detail.rect, sources.get(frame.sourceId)!))))
  if (!hasSources([project])) throw Error('BrokenReferences')
  let historyLost = false
  try {
    for (const previous of [...past, ...future]) {
      if (previous.frames.length) validateProject(previous, draftId)
    }
    historyLost = !hasSources([...past, ...future])
  } catch {
    historyLost = true
  }
  const snapshot = { project, past: historyLost ? [] : past, future: historyLost ? [] : future }
  return { head: headOf(record)!, snapshot, sources, historyLost }
}

export async function commitDraft(
  expected: Head | null, snapshot: Snapshot, sources: ReadonlyMap<string, Source>,
  beforeComplete?: (abort: () => void) => void,
): Promise<Head> {
  const db = await database()
  const tx = db.transaction(['drafts', 'sources'], 'readwrite', { durability: 'strict' })
  // Subscribe before any request can fail, including deliberate aborts in the acceptance harness.
  void tx.done.catch(() => {})
  const drafts = tx.objectStore('drafts')
  const blobs = tx.objectStore('sources')
  try {
    const previous = await drafts.get('active')
    if (previous?.schemaVersion !== undefined && previous.schemaVersion !== 1) throw Error('UnsupportedVersion')
    if (!sameHead(headOf(previous), expected)) throw Error('HeadConflict')
    const draftId = snapshot.project.id
    const head = { draftId, revision: (expected?.revision ?? 0) + 1 }
    const live = references([snapshot.project, ...snapshot.past, ...snapshot.future])
    const previousKeys = previous ? await blobs.index('draftId').getAllKeys(previous.draftId) : []
    const old = new Set(previousKeys)
    for (const key of live) {
      if (old.has(key)) continue
      const source = sources.get(key)
      if (!source || source.draftId !== draftId) throw Error('BrokenReferences')
      await blobs.add(source)
    }
    for (const key of old) if (!live.has(key)) await blobs.delete(key)
    await drafts.put({ ...snapshot, ...head, schemaVersion: 1, savedAt: Date.now() }, 'active')
    beforeComplete?.(() => tx.abort())
    await tx.done
    return head
  } catch (error) {
    try { tx.abort() } catch { /* The transaction may have already aborted. */ }
    await tx.done.catch(() => {})
    throw error
  }
}

export async function acquireDraftLock(): Promise<(() => void) | null> {
  if (!navigator.locks) throw Error('LocksUnavailable')
  return new Promise((resolve, reject) => {
    void navigator.locks.request('vitrina:active-draft', { ifAvailable: true }, lock => {
      if (!lock) return resolve(null)
      return new Promise<void>(release => resolve(release))
    }).catch(reject)
  })
}
