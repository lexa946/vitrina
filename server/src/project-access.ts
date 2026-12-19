import type { Pool, PoolClient } from 'pg'
import { freeTemplates, hasPro } from '../../src/cabinet/contracts'
import type { Session } from './auth'
import { CabinetError } from './contracts'

// Independent of the catalog's sort order, filters and pagination.
export async function freeProject(db: Pool | PoolClient, auth: Session) {
  if (hasPro(auth)) return undefined
  const { rows } = await db.query<{ id: string }>(`
    SELECT p.id FROM cabinet_projects p
    JOIN cabinet_revisions r ON r.project_id=p.id AND r.revision=p.head_revision
    WHERE p.owner_id=$1 AND p.deleted_at IS NULL AND r.snapshot->'template'->>'id'=ANY($2::text[])
    ORDER BY p.updated_at DESC, p.id DESC LIMIT 1`, [auth.accountId, freeTemplates])
  return rows[0]?.id ?? null
}

export async function requireProject(db: Pool | PoolClient, auth: Session, id: string) {
  const available = await freeProject(db, auth)
  if (available === undefined || available === id) return
  const owned = await db.query('SELECT 1 FROM cabinet_projects WHERE owner_id=$1 AND id=$2 AND deleted_at IS NULL', [auth.accountId, id])
  if (owned.rowCount) throw new CabinetError(403, 'ProjectLocked')
}

export async function checkStoredProject(db: Pool | PoolClient, auth: Session, result: unknown) {
  if (result && typeof result === 'object' && 'projectId' in result && typeof result.projectId === 'string') {
    await requireProject(db, auth, result.projectId)
  }
}
