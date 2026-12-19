import { type Pool, type PoolClient } from 'pg'
import { checkSession, hash, type Session } from './auth'
import { checkStoredProject } from './project-access'
import { conflict } from './contracts'
import { transaction } from './db'

export type Result<T> = { status: number; body: T }
type Stored = { request_hash: string; status: number; result: unknown; usable: boolean }

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined)
    entries.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
  }
  return JSON.stringify(value)
}

export async function accountTransaction<T>(
  pool: Pool, session: Session, action: (db: PoolClient) => Promise<T>,
) {
  return transaction(pool, async db => {
    await checkSession(db, session)
    const account = await db.query('SELECT cabinet_pro_active(is_pro,pro_expires_at) AS is_pro FROM cabinet_accounts WHERE id=$1 FOR UPDATE', [session.accountId])
    session.isPro = account.rows[0].is_pro
    return action(db)
  })
}

export async function operation<T>(
  pool: Pool, session: Session, key: string, input: unknown, action: (db: PoolClient) => Promise<Result<T>>,
): Promise<Result<T>> {
  const digest = hash(canonical(input))
  return accountTransaction(pool, session, async db => {
    const { rows: [old] } = await db.query<Stored>(`
      SELECT request_hash,status,result, created_at > now() - interval '30 days' AS usable
      FROM cabinet_operations WHERE owner_id=$1 AND key=$2`, [session.accountId, key])
    if (old) {
      if (old.request_hash !== digest) return conflict('IdempotencyMismatch')
      if (!old.usable) return conflict('OperationExpired')
      await checkStoredProject(db, session, old.result)
      return { status: old.status, body: old.result as T }
    }
    const outcome = await action(db)
    await db.query(`
      INSERT INTO cabinet_operations(owner_id,key,request_hash,status,result)
      VALUES ($1,$2,$3,$4,$5::jsonb)`, [session.accountId, key, digest, outcome.status, JSON.stringify(outcome.body)])
    return outcome
  })
}
