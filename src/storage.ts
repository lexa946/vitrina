import { openDB, type DBSchema } from 'idb'
import type { Project, Snapshot, Source } from './model'
import { decodeProject, encodeSnapshot } from './project-codec'
import { references } from './project-history'
import { hasProjectSources } from './project-validation'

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

async function previousDraft() {
  if (!indexedDB.databases) return
  const databases = await indexedDB.databases()
  const previous = databases.find(db => db.name === 'vitrina')
  if (!previous?.name || databases.some(db => db.name === 'skrinpak')) return
  const db = await openDB<Schema>(previous.name)
  try {
    const tx = db.transaction(db.objectStoreNames)
    const [draft, sources, imports] = await Promise.all([
      tx.objectStore('drafts').get('active'),
      tx.objectStore('sources').getAll(),
      db.objectStoreNames.contains('imports') ? tx.objectStore('imports').getAll() : [],
    ])
    await tx.done
    return { draft, sources, imports, version: db.version }
  } finally {
    db.close()
  }
}

function database() {
  if (!connection) {
    const importVersion = import.meta.env.DEV && import.meta.env.VITE_CABINET_TEST === '1' ? 2 : undefined
    const opened = previousDraft().then(previous => openDB<Schema>('skrinpak', importVersion ?? previous?.version, {
      upgrade(db, oldVersion, newVersion, tx) {
        if (oldVersion < 1) {
          db.createObjectStore('drafts')
          db.createObjectStore('sources', { keyPath: 'id' }).createIndex('draftId', 'draftId')
        }
        if (newVersion === 2) db.createObjectStore('imports')
        if (oldVersion === 0 && previous) {
          if (previous.draft) void tx.objectStore('drafts').put(previous.draft, 'active')
          for (const source of previous.sources) void tx.objectStore('sources').put(source)
          for (const pin of previous.imports) void tx.objectStore('imports').put(pin, pin.accountId)
        }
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
    }))
    connection = opened
    void opened.catch(() => { if (connection === opened) connection = undefined })
  }
  return connection
}

export function sameHead(a: Head | null | undefined, b: Head | null | undefined) {
  return a?.draftId === b?.draftId && a?.revision === b?.revision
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
  const { project: savedProject, past: savedPast, future: savedFuture, draftId, schemaVersion } = record
  if (schemaVersion !== 1 && schemaVersion !== 2) throw Error('UnsupportedVersion')
  const project = decodeProject(savedProject, draftId)
  const list = await tx.objectStore('sources').index('draftId').getAll(draftId)
  await tx.done
  const sources = new Map(list.map(source => [source.id, source]))
  if (!hasProjectSources([project], sources)) throw Error('BrokenReferences')
  let historyLost = false
  let past: Project[] = []
  let future: Project[] = []
  try {
    past = savedPast.map(previous => decodeProject(previous, draftId))
    future = savedFuture.map(previous => decodeProject(previous, draftId))
    historyLost = !hasProjectSources([...past, ...future], sources)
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
    await drafts.put({ ...encodeSnapshot(snapshot), ...head, schemaVersion: 2, savedAt: Date.now() }, 'active')
    beforeComplete?.(() => tx.abort())
    await tx.done
    return head
  } catch (error) {
    try { tx.abort() } catch { /* The transaction may have already aborted. */ }
    await tx.done.catch(() => {})
    throw error
  }
}

export async function deleteDraft(expected: Head) {
  const db = await database()
  const withImports = db.objectStoreNames.contains('imports')
  const stores = withImports ? ['drafts', 'sources', 'imports'] as const : ['drafts', 'sources'] as const
  const tx = db.transaction(stores, 'readwrite', { durability: 'strict' })
  void tx.done.catch(() => {})
  const drafts = tx.objectStore('drafts')
  const sources = tx.objectStore('sources')
  if (!sameHead(headOf(await drafts.get('active')), expected)) throw Error('HeadConflict')
  const pins = withImports ? await tx.objectStore('imports').getAll() : []
  const pinned = references(pins.filter(pin => pin.expiresAt > Date.now()).map(pin => pin.project))
  const keys = await sources.index('draftId').getAllKeys(expected.draftId)
  await Promise.all([drafts.delete('active'), ...keys.filter(id => !pinned.has(id)).map(id => sources.delete(id))])
  await tx.done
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
    void navigator.locks.request('skrinpak:active-draft', { ifAvailable: true }, lock => {
      if (!lock) return resolve(null)
      return new Promise<void>(release => resolve(release))
    }).catch(reject)
  })
}
