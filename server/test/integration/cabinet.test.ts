import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { after, before, test } from 'node:test'
import { DeleteObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3'
import { Pool } from 'pg'
import sharp from 'sharp'
import { createCabinet } from '../../src/app'
import { hash } from '../../src/auth'
import type { Snapshot } from '../../src/contracts'
import { migrate } from '../../src/db'
import { collectCabinetObjects } from '../../src/jobs'
import { awaitBuckets, probeDependencies } from '../../src/probe-config'

const deps = probeDependencies()
const { origin } = deps
const schema = 'test_' + randomUUID().replaceAll('-', '')
const pool = new Pool({ ...deps.pool.options, options: `-c search_path=${schema}` })
const journals: string[] = []
let url: string
let dropReply = false
const app = createCabinet({
  ...deps,
  pool,
  afterCommit(_request, reply) {
    if (!dropReply) return
    dropReply = false
    reply.hijack()
    reply.raw.destroy()
  },
})
before(async () => {
  await deps.pool.query(`CREATE SCHEMA "${schema}"`)
  await migrate(pool)
  await awaitBuckets(deps)
  url = (await app.listen({ host: '127.0.0.1', port: 0 })) + '/api/v1'
})
after(async () => {
  try {
    await app.close()
    const assets = (await pool.query<{ object_key: string }>('SELECT object_key FROM cabinet_upload_attempts')).rows
    for (const item of assets) await deps.client.send(new DeleteObjectCommand({ Bucket: deps.bucket, Key: item.object_key }))
    for (const key of journals) await deps.client.send(new DeleteObjectCommand({ Bucket: deps.journalBucket, Key: key }))
  } finally {
    deps.client.destroy()
    await pool.end()
    await deps.pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
    await deps.pool.end()
  }
})

type Credentials = { cookie: string; account: { id: string; email: string }; csrf: string }
type Call = { method?: string; body?: object | Buffer; expected?: number; key?: string; etag?: number; extra?: Record<string, string> }
const nonce = () => `${randomUUID()}@skrinpak.test`
const cookieOf = (response: Response) => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')

function call(path: string, account?: Credentials, params: Call = {}) {
  const { method = 'GET', body, key, etag, extra } = params
  const binary = Buffer.isBuffer(body)
  return fetch(url + path, {
    method,
    headers: {
      Origin: origin,
      ...(account ? { Cookie: account.cookie, 'X-Skrinpak-Account': account.account.id, 'X-CSRF-Token': account.csrf } : {}),
      ...(body ? { 'Content-Type': binary ? 'application/octet-stream' : 'application/json' } : {}),
      ...(key ? { 'Idempotency-Key': key } : {}),
      ...(etag ? { 'If-Match': `"${etag}"` } : {}),
      ...extra,
    },
    body: !body ? undefined : binary ? new Uint8Array(body) : JSON.stringify(body),
  })
}

async function json(path: string, account?: Credentials, params: Call = {}) {
  const response = await call(path, account, params)
  const body = await response.json()
  assert.equal(response.status, params.expected ?? 200, JSON.stringify(body))
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  return body
}

async function challenge(email: string) {
  const response = await call('/auth/challenges', undefined, { method: 'POST', body: { email } })
  const issued = await response.json()
  assert.equal(response.status, 201, JSON.stringify(issued))
  assert.match(issued.testCode, /^\d{6}$/)
  return { ...issued, cookie: cookieOf(response) } as { challengeId: string; testCode: string; cookie: string }
}

async function login(email: string): Promise<Credentials> {
  const issued = await challenge(email)
  const response = await call('/auth/verify', undefined, {
    method: 'POST', body: { challengeId: issued.challengeId, code: issued.testCode },
    extra: { Cookie: issued.cookie },
  })
  const session = await response.json()
  assert.equal(response.status, 200, JSON.stringify(session))
  const cookie = response.headers.getSetCookie().find(value => value.startsWith('__Host-skrinpak-session='))!
  assert.match(cookie, /Secure; HttpOnly; SameSite=Lax; Path=\//)
  return { ...session, cookie: cookie.split(';')[0] }
}

test('выключение записи v2 оставляет созданный снимок читаемым', async () => {
  const account = await login(nonce())
  await pool.query('UPDATE cabinet_accounts SET is_pro=true WHERE id=$1', [account.account.id])
  const extra = { 'X-Skrinpak-Snapshot-Schema': '2' }
  const head = await json('/projects', account, {
    method: 'POST', expected: 201, key: randomUUID(), extra,
    body: { projectName: 'Совместимый откат', template: { id: 'frameless', version: 1 } },
  })
  const compatible = createCabinet({ ...deps, pool, journalBucket: undefined, editorV2Write: false })
  try {
    const url = `/api/v1/projects/${head.projectId}`
    const headers = { ...extra, Origin: origin, Cookie: account.cookie,
      'X-Skrinpak-Account': account.account.id, 'X-CSRF-Token': account.csrf }
    const before = await compatible.inject({ method: 'GET', url, headers })
    assert.equal(before.statusCode, 200)
    assert.equal(before.json().snapshot.schemaVersion, 2)
    const blocked = await compatible.inject({ method: 'PUT', url: url + '/head',
      headers: { ...headers, 'If-Match': '"1"', 'Idempotency-Key': randomUUID() },
      payload: { ...head.snapshot, projectName: 'Не должен записаться' } })
    assert.equal(blocked.statusCode, 409)
    assert.equal(blocked.json().code, 'EditorWriteDisabled')
    const after = await compatible.inject({ method: 'GET', url, headers })
    assert.deepEqual(after.json().snapshot, head.snapshot)
  } finally { await compatible.close() }
})

test('test code is bound to the browser, cooldown, expiry, attempt limit and revocation', async () => {
  const email = nonce()
  const issued = await challenge(email)
  await json('/auth/challenges', undefined, { method: 'POST', body: { email }, expected: 429 })
  const verification = { challengeId: issued.challengeId, code: issued.testCode }
  await json('/auth/verify', undefined, { method: 'POST', body: verification, expected: 422 })
  const wrong = issued.testCode === '000000' ? '000001' : '000000'
  for (let i = 0; i < 5; i++) await json('/auth/verify', undefined, {
    method: 'POST', body: { ...verification, code: wrong }, extra: { Cookie: issued.cookie }, expected: 422,
  })
  await json('/auth/verify', undefined, { method: 'POST', body: verification, extra: { Cookie: issued.cookie }, expected: 422 })
  const expired = await challenge(nonce())
  await pool.query("UPDATE cabinet_login_challenges SET expires_at=now()-interval '1 second' WHERE id=$1", [expired.challengeId])
  await json('/auth/verify', undefined, {
    method: 'POST', body: { challengeId: expired.challengeId, code: expired.testCode },
    extra: { Cookie: expired.cookie }, expected: 422,
  })
  const signedIn = await login(nonce())
  await json('/projects', signedIn)
  const logout = await call('/auth/logout', signedIn, { method: 'POST' })
  assert.equal(logout.status, 204)
  await json('/projects', signedIn, { expected: 401 })
})

test('restore reset invalidates existing cookies and unexpired challenges while projects survive', async () => {
  const email = nonce()
  const signedIn = await login(email)
  const project = await json('/projects', signedIn, {
    method: 'POST', expected: 201, key: randomUUID(),
    body: { projectName: 'Восстановленная серия', template: { id: 'clean', version: 1 } },
  })
  const pending = await challenge(nonce())
  await pool.query(await readFile(new URL('../../ops/revoke-restored-sessions.sql', import.meta.url), 'utf8'))
  assert.equal((await json('/session', signedIn)).account, null)
  await json(`/projects/${project.projectId}`, signedIn, { expected: 401 })
  await json('/auth/verify', undefined, { method: 'POST', expected: 422, extra: { Cookie: pending.cookie },
    body: { challengeId: pending.challengeId, code: pending.testCode } })
  const fresh = await login(email)
  assert.equal((await json(`/projects/${project.projectId}`, fresh)).snapshot.projectName, 'Восстановленная серия')
})

test('real PostgreSQL and S3 keep one full revision across lost response, race, export and copy', async context => {
  const email = nonce()
  const owner = await login(email)
  await pool.query('UPDATE cabinet_accounts SET is_pro=true WHERE id=$1', [owner.account.id])
  // Skip waiting for the resend period before opening the same account on a second device.
  await pool.query("UPDATE cabinet_login_challenges SET created_at=now()-interval '61 seconds' WHERE email=$1", [email])
  const second = await login(email)
  const other = await login(nonce())
  const start = await json('/projects', owner, {
    method: 'POST', expected: 201, key: randomUUID(),
    body: { projectName: 'Проба сохранения', template: { id: 'clean', version: 1 } },
  })
  for (const path of ['/projects']) {
    await json(path, second, {
      method: 'POST', expected: 409, key: randomUUID(),
      body: { projectName: '  ПРОБА сохранения ', template: { id: 'frameless', version: 1 } },
    })
  }
  const project = start.projectId as string
  const endpoint = `/projects/${project}`
  assert.equal(start.revision, 1)
  assert.equal((await json('/projects', second)).projects[0].frameCount, 0)
  await json(endpoint, other, { expected: 404 })
  await json(endpoint, owner, { extra: { 'X-Skrinpak-Account': other.account.id }, expected: 409 })
  await json(endpoint, owner, { method: 'PATCH', etag: 1, key: randomUUID(), body: { projectName: 'sandbox' },
    extra: { Origin: 'https://other.invalid' }, expected: 403 })
  const original = await readFile(new URL('../../../assets/punkt-screens/01-today.png', import.meta.url))
  const thumb = await sharp(original).resize(180, 320).jpeg().toBuffer()
  const upload = async (kind: 'source' | 'thumbnail', bytes: Buffer) => {
    const data = { scopeKind: 'project', scopeId: project, kind, bytes: bytes.length, sha256: hash(bytes) }
    const intent = await json('/uploads', owner, { method: 'POST', expected: 201, body: data })
    assert.equal((await json('/uploads', owner, { method: 'POST', expected: 201, body: data })).uploadId, intent.uploadId)
    return intent.uploadId as string
  }
  const sourceId = await upload('source', original)
  const thumbId = await upload('thumbnail', thumb)
  const sourceUpload = `/uploads/${sourceId}`
  const sourceMetadata = { scopeKind: 'project', scopeId: project, kind: 'source', bytes: original.length, sha256: hash(original) }
  assert.equal((await json(sourceUpload, owner)).uploadId, sourceId)
  await json(sourceUpload, other, { expected: 404 })
  await json(sourceUpload + '/content', other, { method: 'PUT', body: original, expected: 404 })
  await json('/uploads', other, { method: 'POST', body: sourceMetadata, expected: 404 })
  const forbidden = await json('/uploads', owner, {
    method: 'POST', body: sourceMetadata, extra: { Origin: 'https://other.invalid' }, expected: 403,
  })
  assert.equal(forbidden.code, 'OriginRejected')
  const oversized = await json('/uploads', owner, {
    method: 'POST', body: { ...sourceMetadata, bytes: 12_000_001 }, expected: 422,
  })
  assert.equal(oversized.code, 'InvalidUpload')
  const wrongType = await json(sourceUpload + '/content', owner, { method: 'PUT', body: {}, expected: 415 })
  assert.equal(wrongType.code, 'UnsupportedMediaType')
  const frames = Array.from({ length: 3 }, (_, i) => ({ id: randomUUID(), sourceId, title: `Кадр ${i + 1}` }))
  const snapshot: Snapshot = { ...start.snapshot, frames, thumbnailAssetId: thumbId }
  await json(endpoint + '/head', owner, { method: 'PUT', etag: 1, key: randomUUID(), body: snapshot, expected: 409 })
  assert.equal((await json(endpoint, second)).revision, 1)
  assert.equal((await json(`/uploads/${sourceId}/content`, owner, { method: 'PUT', body: original })).assetId, sourceId)
  await json(`/uploads/${thumbId}/content`, owner, { method: 'PUT', body: thumb })
  await json(endpoint + `/revisions/2/files/${sourceId}`, owner, { expected: 404 })
  const key = randomUUID()
  dropReply = true
  const stamp = performance.now()
  await assert.rejects(call(endpoint + '/head', owner, { method: 'PUT', etag: 1, key, body: snapshot }))
  const published = await json(endpoint + '/head', owner, { method: 'PUT', etag: 1, key, body: snapshot })
  context.diagnostic(`First publication with lost reply and retry: ${Math.round(performance.now() - stamp)} ms, loopback`)
  assert.equal(published.revision, 2)
  assert.equal(published.renderRevision, 2)
  await json(endpoint + '/head', owner, { method: 'PUT', etag: 1, key, body: { ...snapshot, projectName: 'Иное' }, expected: 409 })
  const ready = await json(endpoint, second)
  const asset = ready.files.find((file: { assetId: string }) => file.assetId === sourceId)
  const file = await fetch(url.replace('/api/v1', '') + asset.url, {
    headers: { Cookie: second.cookie, 'X-Skrinpak-Account': second.account.id },
  })
  assert.equal(file.status, 200)
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), original)
  await json(asset.url.replace('/api/v1', ''), other, { expected: 404 })
  const { rows: [stored] } = await pool.query('SELECT object_key FROM cabinet_upload_attempts WHERE intent_id=$1', [sourceId])
  assert.notEqual((await fetch(`${process.env.CABINET_S3_ENDPOINT ?? "http://127.0.0.1:58335"}/skrinpak-probe/${stored.object_key}`)).status, 200)
  const race = await Promise.all([owner, second].map((device, i) => call(endpoint + '/head', device, {
    method: 'PUT', etag: 2, key: randomUUID(), body: { ...snapshot, series: { ...snapshot.series, appName: `Проект ${i + 1}` } },
  })))
  assert.deepEqual(race.map(result => result.status).sort(), [200, 412])
  const late = await json(endpoint + '/exports', owner, { method: 'POST', key: randomUUID(), body: { revision: 2, renderRevision: 2 } })
  assert.equal(late.status, 'modified')
  const exported = await json(endpoint + '/exports', owner, { method: 'POST', key: randomUUID(), body: { revision: 3, renderRevision: 3 } })
  assert.equal(exported.status, 'exported')
  const renamed = await json(endpoint, owner, { method: 'PATCH', etag: 3, key: randomUUID(), body: { projectName: 'Релиз' } })
  assert.equal(renamed.revision, 4)
  assert.equal(renamed.renderRevision, 3)
  assert.equal(renamed.status, 'exported')
  const duplicate = await json(endpoint + '/duplicate', owner, { method: 'POST', etag: 4, key: randomUUID(),
    body: { projectName: 'Следующий релиз' }, expected: 201 })
  assert.equal(duplicate.status, 'draft')
  assert.notEqual(duplicate.snapshot.frames[0].id, frames[0].id)
  assert.equal(duplicate.snapshot.frames[0].sourceId, sourceId)
  assert.equal((await json('/projects', second)).projects.length, 2)
  const firstOldest = await json('/projects?order=asc&limit=1', owner)
  assert.equal(firstOldest.atLimit, false)
  assert.equal(firstOldest.projects[0].projectId, project)
  const afterOldest = `cursor=${encodeURIComponent(firstOldest.nextCursor)}`
  const nextOldest = await json(`/projects?order=asc&limit=1&${afterOldest}`, owner)
  assert.equal(nextOldest.projects[0].projectId, duplicate.projectId)
  assert.equal(nextOldest.nextCursor, null)
  assert.equal((await json('/projects?limit=1', owner)).projects[0].projectId, duplicate.projectId)
  await json(`/projects?${afterOldest}`, owner, { expected: 422 })
  const remove = async (projectId: string, etag: number) => {
    const key = randomUUID()
    const journal = `deletions/${projectId}/${key}.json`
    journals.push(journal)
    await json(`/projects/${projectId}`, owner, { method: 'DELETE', etag, key, expected: 202 })
    for (let attempt = 0; attempt < 15; attempt++) {
      if ((await json(`/operations/${key}`, owner)).state === 'deleted') {
        await deps.client.send(new HeadObjectCommand({ Bucket: deps.journalBucket, Key: journal }))
        return
      }
      await new Promise(resolve => setTimeout(resolve, 175))
    }
    throw Error('Deletion did not finish')
  }
  await pool.query('UPDATE cabinet_accounts SET is_pro=false WHERE id=$1', [owner.account.id])
  await json(endpoint, owner, { expected: 403 })
  await json(endpoint, other, { method: 'DELETE', etag: 4, key: randomUUID(), expected: 404 })
  assert.equal((await json('/projects?order=asc&limit=1', owner)).atLimit, true)
  await remove(project, 4)
  await json(endpoint, second, { expected: 404 })
  await collectCabinetObjects({ ...deps, pool })
  await deps.client.send(new HeadObjectCommand({ Bucket: deps.bucket, Key: stored.object_key }))
  const copy = await json(`/projects/${duplicate.projectId}`, second)
  assert.equal(copy.files.find((file: { assetId: string }) => file.assetId === sourceId).bytes, original.length)
  await remove(duplicate.projectId, 1)
  const backup = await pool.connect()
  await backup.query('SELECT pg_advisory_lock(2362, 17041)')
  try {
    await collectCabinetObjects({ ...deps, pool })
    await deps.client.send(new HeadObjectCommand({ Bucket: deps.bucket, Key: stored.object_key }))
  } finally {
    await backup.query('SELECT pg_advisory_unlock(2362, 17041)')
    backup.release()
  }
  await collectCabinetObjects({ ...deps, pool })
  await assert.rejects(deps.client.send(new HeadObjectCommand({ Bucket: deps.bucket, Key: stored.object_key })),
    (error: { $metadata?: { httpStatusCode?: number } }) => error.$metadata?.httpStatusCode === 404)
})

test('account deletion requires confirmation, removes files and sessions and isolates other owners', async () => {
  const email = nonce()
  const owner = await login(email)
  await pool.query("UPDATE cabinet_login_challenges SET created_at=now()-interval '61 seconds' WHERE email=$1", [email])
  const second = await login(email)
  const other = await login(nonce())
  const create = (user: Credentials) => json('/projects', user, {
    method: 'POST', expected: 201, key: randomUUID(),
    body: { projectName: randomUUID(), template: { id: 'clean', version: 1 } },
  })
  await pool.query('UPDATE cabinet_accounts SET is_pro=true WHERE id=$1', [owner.account.id])
  const project = await create(owner)
  await create(owner)
  await create(other)
  const bytes = await readFile(new URL('../../../assets/punkt-screens/01-today.png', import.meta.url))
  const intent = await json('/uploads', owner, { method: 'POST', expected: 201, body: {
    scopeKind: 'project', scopeId: project.projectId, kind: 'source', bytes: bytes.length, sha256: hash(bytes),
  } })
  await json('/uploads/' + intent.uploadId + '/content', owner, { method: 'PUT', body: bytes })
  const { rows: [file] } = await pool.query('SELECT object_key FROM cabinet_upload_attempts WHERE intent_id=$1', [intent.uploadId])
  const head = () => deps.client.send(new HeadObjectCommand({ Bucket: deps.bucket, Key: file.object_key }))
  await head()
  const remove = { method: 'DELETE', body: { email } }
  await json('/account', owner, { ...remove, body: { email: other.account.email }, expected: 422 })
  await json('/account', owner, { ...remove, extra: { 'X-CSRF-Token': 'wrong' }, expected: 403 })
  assert.equal((await json('/account', owner)).projects, 2)
  journals.push('account-deletions/' + owner.account.id + '.json')
  assert.equal((await call('/account', owner, remove)).status, 204)
  await json('/account', second, { expected: 401 })
  await json('/projects', owner, { expected: 401 })
  assert.equal((await json('/account', other)).projects, 1)
  await collectCabinetObjects({ ...deps, pool })
  await assert.rejects(head, { name: 'NotFound' })
  const fresh = await login(email)
  assert.notEqual(fresh.account.id, owner.account.id)
  assert.equal((await json('/account', fresh)).projects, 0)
})

test('лимит в 10 проектов действует для создания и копирования в одном аккаунте', async () => {
  const account = await login(nonce())
  await pool.query('UPDATE cabinet_accounts SET is_pro=true WHERE id=$1', [account.account.id])
  const extra = { 'X-Skrinpak-Snapshot-Schema': '2' }
  const create = (index: number, expected = 201) => json('/projects', account, {
    method: 'POST', key: randomUUID(), expected, extra,
    body: { projectName: 'Проект ' + index, template: { id: 'frameless', version: 1 } },
  })
  for (let i = 1; i < 10; i++) await create(i)
  const tenth = await create(10)
  assert.equal((await create(11, 409)).code, 'ProjectLimitReached')
  const endpoint = '/projects/' + tenth.projectId
  const copy = await json(endpoint + '/duplicate', account, { method: 'POST', etag: 1, key: randomUUID(), extra,
    body: { projectName: 'Копия' }, expected: 409 })
  assert.equal(copy.code, 'ProjectLimitReached')
  assert.equal((await json('/projects', account, { extra })).projects.length, 10)
  assert.equal((await json('/projects?limit=1', account, { extra })).atLimit, true)
  await pool.query('UPDATE cabinet_accounts SET is_pro=false WHERE id=$1', [account.account.id])
  const expired = await json('/projects', account, { extra })
  assert.equal(expired.atLimit, false)
  assert.ok(expired.projects.every((p: {locked:boolean}) => p.locked))
  const free = () => ({ projectName: randomUUID(), template: {id:'clean',version:1} })
  await json('/projects', account, {method:'POST', key:randomUUID(), extra, body:free(), expected:201})
  await json('/projects', account, {method:'POST', key:randomUUID(), extra, body:free(), expected:409})
  await pool.query('UPDATE cabinet_accounts SET is_pro=true WHERE id=$1', [account.account.id])
  await json(endpoint, account, {extra})
  assert.equal((await json('/projects', account, { extra })).atLimit, true)
})
