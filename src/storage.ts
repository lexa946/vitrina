import { openDB, type DBSchema } from 'idb'
import { validCrop } from './editor/crop'
import { maxFrames, references, validFitRect, validPlacement, type Project, type Snapshot, type Source } from './model'
import { supportsSchemaV1, isSeriesComposition, templateIds, templateKey } from './templates/template-registry'

export type Head = { draftId: string; revision: number }
type Record = Snapshot & Head & { schemaVersion: 1 | 2; savedAt: number }
interface Schema extends DBSchema {
  drafts: { key: 'active'; value: Record }
  sources: { key: string; value: Source; indexes: { draftId: string } }
  imports: { key: string; value: ImportPin }
}
export type Draft = { head: Head; snapshot: Snapshot; sources: Map<string, Source>; historyLost: boolean }
export type ImportPin = { accountId: string; head: Head; project: Project; beginKey: string; commitKey: string; expiresAt: number }

let connection: ReturnType<typeof openDB<Schema>> | undefined
export const storageEvents = new EventTarget()

function database() {
  if (!connection) {
    const importVersion = import.meta.env.DEV && import.meta.env.VITE_CABINET_TEST === '1' ? 2 : undefined
    const opened = openDB<Schema>('vitrina', importVersion, {
      upgrade(db, oldVersion, newVersion) {
        if (oldVersion < 1) {
          db.createObjectStore('drafts')
          db.createObjectStore('sources', { keyPath: 'id' }).createIndex('draftId', 'draftId')
        }
        if (newVersion === 2) db.createObjectStore('imports')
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
  if ((project?.schemaVersion !== 1 && project?.schemaVersion !== 2) || project.template?.version !== 1 ||
    !templateIds.includes(project.template.id) ||
    (project.schemaVersion === 1 && !supportsSchemaV1(project.template.id))) throw Error('UnsupportedVersion')
  const hex = (color: string) => /^#[0-9a-f]{6}$/i.test(color)
  const gradient = project.series?.gradientOverride
  const settings = project.series?.v3
  const saved = project.series?.v3ByTemplate
  if (project.id !== id || !Array.isArray(project.frames) ||
    project.frames.length > maxFrames || new Set(project.frames.map(frame => frame.id)).size !== project.frames.length ||
    typeof project.series?.appName !== 'string' || !['png', 'jpg'].includes(project.series.exportFormat) ||
    (gradient !== null && (!gradient || !hex(gradient.first) || !hex(gradient.last))) ||
    (project.series.textColor !== undefined && !hex(project.series.textColor)) ||
    project.frames.some(frame => !frame.id || !frame.sourceId || typeof frame.title !== 'string' ||
      (frame.sideText !== undefined && typeof frame.sideText !== 'string') ||
      (frame.fit && (project.schemaVersion !== 2 || frame.fit.sourceId !== frame.sourceId ||
        Object.entries(frame.fit.placements ?? {}).some(([key, p]) => !templateIds.map(templateKey).includes(key) || !validPlacement(p)))))) {
    throw Error('BrokenReferences')
  }
  if ((settings && !isSeriesComposition(project.template.id)) ||
    (saved && Object.keys(saved).some(key => !isSeriesComposition(key) || key === project.template.id))) throw Error('BrokenReferences')
  for (const layout of [...(settings ? [settings] : []), ...Object.values(saved ?? {})]) {
    if (!layout) throw Error('BrokenReferences')
    const assigned = Object.values(layout.slots ?? {})
    if (project.schemaVersion !== 2 || !Number.isInteger(layout.count) ||
      layout.count < 3 || layout.count > maxFrames ||
      (layout.palette !== undefined && !['primary', 'alternative'].includes(layout.palette)) ||
      Object.values(layout.colors ?? {}).some(color => typeof color !== 'string' || !hex(color)) ||
      Object.entries(layout.colorsByPalette ?? {}).some(([variant, colors]) =>
        !['primary', 'alternative'].includes(variant) || !colors || typeof colors !== 'object' ||
        Object.values(colors).some(color => typeof color !== 'string' || !hex(color))) ||
      Object.keys(layout.slots ?? {}).some(key => !/^[0-9]$/.test(key)) ||
      new Set(assigned).size !== assigned.length || assigned.some(key => !project.frames.some(frame => frame.id === key)) ||
      Object.values(layout.texts ?? {}).some(value => typeof value !== 'string' || value.length > 8000)) throw Error('BrokenReferences')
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
  if (schemaVersion !== 1 && schemaVersion !== 2) throw Error('UnsupportedVersion')
  validateProject(project, draftId)
  const list = await tx.objectStore('sources').index('draftId').getAll(draftId)
  await tx.done
  const sources = new Map(list.map(source => [source.id, source]))
  const hasSources = (projects: Project[]) => [...references(projects)].every(id => {
    const source = sources.get(id)
    return source?.blob instanceof Blob && source.blob.size === source.byteLength &&
      source.width > 0 && source.height > 0
  }) && projects.every(({ frames }) => frames.every(frame =>
    (!frame.detail || (frame.detail.sourceId === frame.sourceId && validCrop(frame.detail.rect, sources.get(frame.sourceId)!))) &&
    (!frame.fit?.rect || validFitRect(frame.fit.rect, sources.get(frame.sourceId)!))))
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
  const withImports = db.objectStoreNames.contains('imports')
  const stores = withImports ? ['drafts', 'sources', 'imports'] as const : ['drafts', 'sources'] as const
  const tx = db.transaction(stores, 'readwrite', { durability: 'strict' })
  // Subscribe before any request can fail, including deliberate aborts in the acceptance harness.
  void tx.done.catch(() => {})
  const drafts = tx.objectStore('drafts')
  const blobs = tx.objectStore('sources')
  try {
    const previous = await drafts.get('active')
    if (previous?.schemaVersion !== undefined && previous.schemaVersion !== 1 && previous.schemaVersion !== 2) throw Error('UnsupportedVersion')
    if (!sameHead(headOf(previous), expected)) throw Error('HeadConflict')
    const draftId = snapshot.project.id
    const head = { draftId, revision: (expected?.revision ?? 0) + 1 }
    const live = references([snapshot.project, ...snapshot.past, ...snapshot.future])
    const pinned = new Set<string>()
    const expired = new Set<string>()
    for (const pin of withImports ? await tx.objectStore('imports').getAll() : []) {
      if (pin.expiresAt > Date.now()) {
        for (const id of references([pin.project])) pinned.add(id)
      } else {
        for (const id of references([pin.project])) expired.add(id)
        await tx.objectStore('imports').delete(pin.accountId)
      }
    }
    const previousKeys = previous ? await blobs.index('draftId').getAllKeys(previous.draftId) : []
    const old = new Set(previousKeys)
    for (const key of live) {
      if (old.has(key)) continue
      const source = sources.get(key)
      if (!source || source.draftId !== draftId) throw Error('BrokenReferences')
      await blobs.add(source)
    }
    for (const key of new Set([...old, ...expired])) if (!live.has(key) && !pinned.has(key)) await blobs.delete(key)
    await drafts.put({ ...snapshot, ...head, schemaVersion: snapshot.project.schemaVersion, savedAt: Date.now() }, 'active')
    beforeComplete?.(() => tx.abort())
    await tx.done
    return head
  } catch (error) {
    try { tx.abort() } catch { /* The transaction may have already aborted. */ }
    await tx.done.catch(() => {})
    throw error
  }
}

export async function readImport(account: string) {
  const item = await (await database()).get('imports', account)
  return item && item.expiresAt > Date.now() ? item : undefined
}

export async function pinImport(account: string, shown: Head) {
  const existing = await readImport(account)
  if (existing) return existing
  const release = await acquireDraftLock()
  if (!release) throw Error('DraftBusy')
  try {
    const current = await readImport(account)
    if (current) return current
    const draft = await loadDraft()
    if (!draft || !sameHead(draft.head, shown)) throw Error('LocalDraftChanged')
    const pin: ImportPin = { accountId: account, head: draft.head, project: draft.snapshot.project,
      beginKey: crypto.randomUUID(), commitKey: crypto.randomUUID(), expiresAt: Date.now() + 7 * 86400_000 }
    const db = await database()
    const tx = db.transaction('imports', 'readwrite', { durability: 'strict' })
    await tx.store.put(pin, account)
    await tx.done
    return pin
  } finally { release() }
}

export async function pinnedSources(pin: ImportPin) {
  const tx = (await database()).transaction('sources')
  const sources = await Promise.all([...references([pin.project])].map(id => tx.store.get(id)))
  await tx.done
  const result = new Map<string, Source>()
  for (const source of sources) {
    if (!source || source.draftId !== pin.head.draftId) throw Error('BrokenReferences')
    result.set(source.id, source)
  }
  return result
}

export async function releaseImport(account: string) {
  const tx = (await database()).transaction(['imports', 'sources', 'drafts'], 'readwrite', { durability: 'strict' })
  const imports = tx.objectStore('imports')
  const pin = await imports.get(account)
  if (pin) {
    const active = await tx.objectStore('drafts').get('active')
    const others = (await imports.getAll()).filter(item => item.accountId !== account && item.expiresAt > Date.now())
    const live = references([...others.map(item => item.project), ...(active ? [active.project, ...active.past, ...active.future] : [])])
    for (const id of references([pin.project])) if (!live.has(id)) await tx.objectStore('sources').delete(id)
    await imports.delete(account)
  }
  await tx.done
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
