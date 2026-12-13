import { randomUUID } from 'node:crypto'
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import type { Pool, PoolClient } from 'pg'
import type { Session } from './auth'
import { hash } from './auth'
import { CabinetError, conflict, invalid, notFound, type Upload } from './contracts'
import { decode } from './decode'
import { accountTransaction } from './operations'

export type Store = { client: S3Client; bucket: string }
type Intent = {
  id: string; kind: Upload['kind']; bytes: number; sha256: string;
  state: 'empty' | 'receiving' | 'ready' | 'rejected' | 'expired';
  expires_at: Date; expired: boolean; leased: boolean;
}

const intentFields = `
  id,kind,bytes,sha256,state,expires_at,expires_at<=now() AS expired,
  coalesce(lease_until>now(),false) AS leased`

function describe(intent: Intent) {
  const state = intent.expired ? 'expired' :
    intent.state === 'receiving' && !intent.leased ? 'empty' : intent.state
  return { uploadId: intent.id, state, expiresAt: intent.expires_at.toISOString(),
    ...(state === 'ready' ? { assetId: intent.id } : {}) }
}

async function assertScope(db: PoolClient, owner: string, input: Upload) {
  const sql = {
    project: 'SELECT 1 FROM cabinet_projects WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL AND pending_delete IS NULL',
    'draft-import': 'SELECT 1 FROM cabinet_draft_imports WHERE owner_id=$1 AND id=$2 AND result_project_id IS NULL',
    'project-fork': 'SELECT 1 FROM cabinet_project_forks WHERE owner_id=$1 AND id=$2 AND result_project_id IS NULL',
    'project-creation': 'SELECT 1 FROM cabinet_project_creations WHERE owner_id=$1 AND id=$2 AND result_project_id IS NULL',
  }[input.scopeKind]
  if (!(await db.query(sql, [owner, input.scopeId])).rowCount) notFound()
}

export async function beginUpload(db: PoolClient, owner: string, input: Upload) {
  if (input.kind === 'thumbnail' && input.bytes > 128 * 1024) throw new CabinetError(413, 'FileTooLarge')
  await assertScope(db, owner, input)
  const { rows: [old] } = await db.query<Intent>(`
    SELECT ${intentFields} FROM cabinet_upload_intents
    WHERE owner_id=$1 AND scope_kind=$2 AND scope_id=$3 AND kind=$4 AND sha256=$5
      AND expires_at>now() AND state IN ('empty','receiving','ready')
    ORDER BY expires_at DESC LIMIT 1`, [owner, input.scopeKind, input.scopeId, input.kind, input.sha256])
  if (old) {
    if (old.bytes !== input.bytes) return conflict('UploadDescriptionMismatch')
    return describe(old)
  }
  const { rows: [quota] } = await db.query<{ used: string }>(`
    SELECT coalesce(sum(bytes),0)::text AS used FROM cabinet_upload_intents u
    WHERE owner_id=$1 AND expires_at>now() AND state IN ('empty','receiving','ready')
      AND NOT EXISTS (SELECT 1 FROM cabinet_revision_assets ra WHERE ra.asset_id=u.id)`, [owner])
  if (Number(quota.used) + input.bytes > 160 * 1024 ** 2) return conflict('UploadQuotaExceeded')
  const { rows: [intent] } = await db.query<Intent>(`
    INSERT INTO cabinet_upload_intents(id,owner_id,scope_kind,scope_id,kind,bytes,sha256,state,expires_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,'empty',now()+interval '24 hours')
    RETURNING ${intentFields}`,
  [randomUUID(), owner, input.scopeKind, input.scopeId, input.kind, input.bytes, input.sha256])
  return describe(intent)
}

async function intentFor(db: Pool | PoolClient, owner: string, id: string, lock = false) {
  const { rows: [intent] } = await db.query<Intent>(`
    SELECT ${intentFields} FROM cabinet_upload_intents WHERE owner_id=$1 AND id=$2${lock ? ' FOR UPDATE' : ''}`, [owner, id])
  return intent ?? notFound()
}

export async function readUpload(db: Pool, owner: string, id: string) {
  return describe(await intentFor(db, owner, id))
}

export async function storeUpload(pool: Pool, store: Store, session: Session, id: string, bytes: Buffer) {
  const initial = await accountTransaction(pool, session, async db => {
    const intent = await intentFor(db, session.accountId, id, true)
    if (intent.expired || intent.state === 'expired') throw new CabinetError(410, 'UploadExpired')
    if (intent.bytes !== bytes.length || intent.sha256 !== hash(bytes)) return invalid('UploadDigestMismatch')
    if (intent.state === 'ready') return { ready: describe(intent) }
    if (intent.state === 'rejected') return invalid('InvalidImage')
    if (intent.leased) return conflict('UploadInProgress')
    const attempt = randomUUID()
    const key = `objects/${attempt}`
    await db.query(`
      INSERT INTO cabinet_upload_attempts(id,intent_id,object_key,collect_after)
      VALUES ($1,$2,$3,now()+interval '5 minutes')`, [attempt, id, key])
    await db.query(`
      UPDATE cabinet_upload_intents
      SET state='receiving',attempt_id=$2,lease_until=now()+interval '90 seconds',expires_at=now()+interval '24 hours'
      WHERE id=$1`, [id, attempt])
    return { attempt, key, kind: intent.kind }
  })
  if (initial.ready) return initial.ready
  const { attempt, key, kind } = initial
  try {
    const info = await decode(bytes, kind)
    const target = { Bucket: store.bucket, Key: key }
    const signal = AbortSignal.timeout(45_000)
    await store.client.send(new PutObjectCommand({
      ...target, Body: bytes, ContentLength: bytes.length, ContentType: info.mime,
      Metadata: { 'skrinpak-sha256': hash(bytes) },
    }), { abortSignal: signal })
    const object = await store.client.send(new HeadObjectCommand(target), { abortSignal: signal })
    if (object.ContentLength !== bytes.length || object.Metadata?.['skrinpak-sha256'] !== hash(bytes)) {
      throw new CabinetError(503, 'ObjectUnavailable')
    }
    return await accountTransaction(pool, session, async db => {
      const { rows: [updated] } = await db.query<Intent>(`
        UPDATE cabinet_upload_intents SET state='ready',lease_until=NULL
        WHERE id=$1 AND attempt_id=$2 AND state='receiving' AND lease_until>now()
        RETURNING ${intentFields}`, [id, attempt])
      if (!updated) return conflict('UploadInProgress')
      await db.query(`
        INSERT INTO cabinet_assets(id,owner_id,attempt_id,kind,mime,raw_width,raw_height,width,height)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, session.accountId, attempt, kind, info.mime, info.rawWidth, info.rawHeight, info.width, info.height])
      return describe(updated)
    })
  } catch (error) {
    // A previous or revoked attempt cannot complete a later attempt. Its key is
    // retained in the attempt table so the collector can recover orphaned bytes.
    await pool.query(`
      UPDATE cabinet_upload_intents SET state=$3,lease_until=NULL
      WHERE id=$1 AND attempt_id=$2 AND state='receiving'`,
    [id, attempt, error instanceof CabinetError && error.status === 422 ? 'rejected' : 'empty'])
    throw error
  }
}

export async function objectStream(store: Store, key: string, expected: number) {
  try {
    const result = await store.client.send(new GetObjectCommand({ Bucket: store.bucket, Key: key }))
    if (!result.Body || result.ContentLength !== expected) {
      if (result.Body && 'destroy' in result.Body) result.Body.destroy()
      throw Error('Object size differs')
    }
    return result.Body
  } catch { throw new CabinetError(503, 'ObjectUnavailable') }
}
