import { PutObjectCommand, type S3Client } from '@aws-sdk/client-s3'
import type { Pool } from 'pg'
import { hash, checkSession, type Session } from './auth'
import { CabinetError } from './contracts'
import { transaction } from './db'

export async function deleteAccount(pool: Pool, client: S3Client, journalBucket: string, session: Session) {
  const owner = session.accountId
  await transaction(pool, async db => {
    // Lock existing sessions before the account, as in accountTransaction.
    await db.query('DELETE FROM cabinet_login_challenges WHERE email=$1', [session.email])
    await db.query('SELECT token_hash FROM cabinet_sessions WHERE account_id=$1 ORDER BY token_hash FOR UPDATE', [owner])
    await checkSession(db, session)
    await db.query('SELECT id FROM cabinet_accounts WHERE id=$1 FOR UPDATE', [owner])
    // A PUT already in flight can finish after this transaction.
    await db.query(`
      INSERT INTO cabinet_object_deletions (object_key, collect_after)
      SELECT t.object_key, CASE WHEN a.id IS NULL THEN t.collect_after ELSE now() END
      FROM cabinet_upload_attempts t JOIN cabinet_upload_intents u ON u.id=t.intent_id
      LEFT JOIN cabinet_assets a ON a.attempt_id=t.id
      WHERE u.owner_id=$1 AND t.closed_at IS NULL`, [owner])
    await db.query('DELETE FROM cabinet_project_forks WHERE owner_id=$1', [owner])
    await db.query('DELETE FROM cabinet_draft_imports WHERE owner_id=$1', [owner])
    await db.query('DELETE FROM cabinet_operations WHERE owner_id=$1', [owner])
    await db.query('DELETE FROM cabinet_revisions WHERE owner_id=$1', [owner])
    await db.query('DELETE FROM cabinet_projects WHERE owner_id=$1', [owner])
    await db.query('DELETE FROM cabinet_assets WHERE owner_id=$1', [owner])
    await db.query(`DELETE FROM cabinet_upload_attempts t USING cabinet_upload_intents u
      WHERE t.intent_id=u.id AND u.owner_id=$1`, [owner])
    await db.query('DELETE FROM cabinet_upload_intents WHERE owner_id=$1', [owner])
    await db.query('DELETE FROM cabinet_sessions WHERE account_id=$1', [owner])
    await db.query('DELETE FROM analytics_events WHERE actor=$1', [hash('account:'+owner)])
    await db.query('DELETE FROM cabinet_accounts WHERE id=$1', [owner])
    await db.query('SET CONSTRAINTS ALL IMMEDIATE')
    try {
      await client.send(new PutObjectCommand({
        Bucket: journalBucket, Key: `account-deletions/${owner}.json`,
        Body: JSON.stringify({ ownerId: owner }), ContentType: 'application/json',
      }), { abortSignal: AbortSignal.timeout(10_000) })
    } catch { throw new CabinetError(503, 'DeletionUnavailable') }
  })
}
