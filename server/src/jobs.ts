import { DeleteObjectCommand, PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import type { Pool } from 'pg'
import { transaction } from './db'

type JobOptions = { pool: Pool; client: S3Client; bucket: string; journalBucket: string }

export async function publishDeletionJobs({ pool, client, journalBucket }: JobOptions) {
  const { rows } = await pool.query<{ id: string; owner_id: string; pending_delete: string }>(`
    SELECT id,owner_id,pending_delete FROM cabinet_projects
    WHERE pending_delete IS NOT NULL AND deleted_at IS NULL ORDER BY updated_at LIMIT 12`)
  for (const project of rows) {
    const { id, owner_id: owner, pending_delete: key } = project
    const record = JSON.stringify({ projectId: id, ownerId: owner, operationId: key })
    await client.send(new PutObjectCommand({
      Bucket: journalBucket, Key: `deletions/${id}/${key}.json`, Body: record, ContentType: 'application/json',
    }), { abortSignal: AbortSignal.timeout(10_000) })
    await transaction(pool, async db => {
      await db.query('SELECT id FROM cabinet_accounts WHERE id=$1 FOR UPDATE', [owner])
      const { rowCount } = await db.query(`
        UPDATE cabinet_projects SET deleted_at=clock_timestamp(),pending_delete=NULL
        WHERE id=$1 AND owner_id=$2 AND pending_delete=$3 AND deleted_at IS NULL`, [id, owner, key])
      if (!rowCount) return
      await db.query('DELETE FROM cabinet_revision_assets WHERE project_id=$1', [id])
      await db.query(`
        UPDATE cabinet_operations SET status=200,result=$3::jsonb WHERE owner_id=$1 AND key=$2`,
      [owner, key, JSON.stringify({ operationId: key, state: 'deleted' })])
    })
  }
}

export async function collectCabinetObjects({ pool, client, bucket }: JobOptions) {
  const lease = await pool.connect()
  let releaseError: Error | undefined
  try {
    const { rows: [lock] } = await lease.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock(2362, 17041) AS locked')
    if (!lock.locked) return
    try { await collect(pool, client, bucket) }
    finally {
      try { await lease.query('SELECT pg_advisory_unlock(2362, 17041)') }
      catch { releaseError = new Error('Unable to release collection lease') }
    }
  } finally { lease.release(releaseError) }
}

async function collect(pool: Pool, client: S3Client, bucket: string) {
  const pending = await pool.query<{ object_key: string }>(`
    SELECT object_key FROM cabinet_object_deletions WHERE collect_after<=now() ORDER BY collect_after LIMIT 100`)
  for (const { object_key: key } of pending.rows) {
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }), { abortSignal: AbortSignal.timeout(10_000) })
      await pool.query('DELETE FROM cabinet_object_deletions WHERE object_key=$1', [key])
    } catch {
      await pool.query("UPDATE cabinet_object_deletions SET collect_after=now()+interval '1 minute' WHERE object_key=$1", [key])
    }
  }
  await pool.query(`
    DELETE FROM cabinet_revisions r USING cabinet_projects p
    WHERE p.id=r.project_id AND p.head_revision<>r.revision AND
      (r.revision<p.head_revision-20 OR r.created_at<now()-interval '7 days')`)
  // Count each historical object once and omit objects still needed by a head.
  for (let batch = 0; batch < 24; batch++) {
    const { rowCount } = await pool.query(`
      WITH history_assets AS (
        SELECT DISTINCT ra.owner_id,ra.asset_id,u.bytes
        FROM cabinet_revision_assets ra
        JOIN cabinet_projects p ON p.id=ra.project_id
        JOIN cabinet_upload_intents u ON u.id=ra.asset_id
        WHERE ra.revision<>p.head_revision AND NOT EXISTS (
          SELECT 1 FROM cabinet_revision_assets live JOIN cabinet_projects current_project ON current_project.id=live.project_id
          WHERE live.asset_id=ra.asset_id AND live.revision=current_project.head_revision)
      ), over_limit AS (
        SELECT owner_id FROM history_assets GROUP BY owner_id HAVING sum(bytes)>268435456
      ), oldest AS (
        SELECT item.project_id,item.revision FROM over_limit accounts CROSS JOIN LATERAL (
          SELECT r.project_id,r.revision FROM cabinet_revisions r JOIN cabinet_projects p ON p.id=r.project_id
          WHERE p.owner_id=accounts.owner_id AND p.head_revision<>r.revision
          ORDER BY r.created_at,r.project_id,r.revision LIMIT 1
        ) item
      )
      DELETE FROM cabinet_revisions r USING oldest WHERE r.project_id=oldest.project_id AND r.revision=oldest.revision`)
    if (!rowCount) break
  }
  await pool.query("DELETE FROM cabinet_operations WHERE status<>202 AND created_at<now()-interval '30 days'")
  await pool.query("DELETE FROM cabinet_login_challenges WHERE created_at<now()-interval '1 day'")
  const assets = await transaction(pool, async db => {
    const { rows } = await db.query<{ id: string; attempt_id: string; object_key: string }>(`
      SELECT a.id,a.attempt_id,t.object_key
      FROM cabinet_assets a
      JOIN cabinet_upload_intents u ON u.id=a.id
      JOIN cabinet_upload_attempts t ON t.id=a.attempt_id
      WHERE a.state='deleting' OR (
        NOT EXISTS (SELECT 1 FROM cabinet_revision_assets ra WHERE ra.asset_id=a.id)
        AND (u.expires_at<=now() OR
          (u.scope_kind='project' AND EXISTS (SELECT 1 FROM cabinet_projects p WHERE p.id=u.scope_id AND p.deleted_at IS NOT NULL))))
      ORDER BY a.id LIMIT 30 FOR UPDATE OF a SKIP LOCKED`)
    const ids = rows.map(row => row.id)
    if (!ids.length) return rows
    // Re-check reference visibility after taking the same asset lock as publication.
    const { rows: marked } = await db.query<{ id: string }>(`
      UPDATE cabinet_assets a SET state='deleting' WHERE a.id=ANY($1::uuid[]) AND
        NOT EXISTS (SELECT 1 FROM cabinet_revision_assets ra WHERE ra.asset_id=a.id) RETURNING a.id`, [ids])
    await db.query("UPDATE cabinet_upload_intents SET state='expired' WHERE id=ANY($1::uuid[])", [marked.map(row => row.id)])
    const doomed = new Set(marked.map(row => row.id))
    return rows.filter(row => doomed.has(row.id))
  })
  for (const asset of assets) {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: asset.object_key }), { abortSignal: AbortSignal.timeout(10_000) })
    await transaction(pool, async db => {
      await db.query("DELETE FROM cabinet_assets WHERE id=$1 AND state='deleting'", [asset.id])
      await db.query('UPDATE cabinet_upload_attempts SET closed_at=now() WHERE id=$1', [asset.attempt_id])
    })
  }
  const { rows: orphans } = await pool.query<{ id: string; object_key: string }>(`
    SELECT t.id,t.object_key FROM cabinet_upload_attempts t
    JOIN cabinet_upload_intents u ON u.id=t.intent_id
    WHERE t.closed_at IS NULL AND t.collect_after<=now() AND
      (u.attempt_id IS DISTINCT FROM t.id OR u.state<>'receiving' OR u.lease_until<=now()) AND
      NOT EXISTS(SELECT 1 FROM cabinet_assets a WHERE a.attempt_id=t.id) LIMIT 30`)
  for (const attempt of orphans) {
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: attempt.object_key }), { abortSignal: AbortSignal.timeout(10_000) })
    await pool.query('UPDATE cabinet_upload_attempts SET closed_at=now() WHERE id=$1', [attempt.id])
  }
}
