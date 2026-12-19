import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { Session } from './auth'
import { conflict, draftImportBody, forkBody, notFound, parse, parseSnapshot } from './contracts'
import { requireProject } from './project-access'
import { operation } from './operations'
import { publishNew } from './projects'
import { ok, respond } from './route-responses'

type Import = { id: string; local_revision: number; result_project_id: string | null }
const importResult = (row: Import) => ({ importId: row.id, localRevision: row.local_revision, projectId: row.result_project_id })
type Fork = { id: string; original_id: string; project_name: string; result_project_id: string | null }

export function registerWorkflowRoutes(scoped: FastifyInstance, { pool, access, id, key, ensureSchema }: {
  pool: Pool
  access: (request: FastifyRequest) => Session
  id: (request: FastifyRequest) => string
  key: (request: FastifyRequest) => string
  ensureSchema: (request: FastifyRequest, version: number, write?: boolean) => void
}) {
      scoped.post('/draft-imports', async (request, reply) => {
        const auth = access(request)
        const input = parse(draftImportBody, request.body)
        return respond(reply, await operation(pool, auth, key(request), ['draft-import', input], async db => {
          await db.query(`
            INSERT INTO cabinet_draft_imports(id,owner_id,local_draft_id,local_revision) VALUES ($1,$2,$3,$4)
            ON CONFLICT(owner_id,local_draft_id) DO NOTHING`, [randomUUID(), auth.accountId, input.localDraftId, input.localRevision])
          const { rows: [row] } = await db.query<Import>(`
            SELECT * FROM cabinet_draft_imports WHERE owner_id=$1 AND local_draft_id=$2`, [auth.accountId, input.localDraftId])
          if (!row.result_project_id && row.local_revision !== input.localRevision) return conflict('ImportSnapshotMismatch')
          return ok(importResult(row), 201)
        }))
      })
      scoped.get('/draft-imports/:id', async request => {
        const { rows: [row] } = await pool.query<Import>(`
          SELECT * FROM cabinet_draft_imports WHERE owner_id=$1 AND id=$2`, [access(request).accountId, id(request)])
        return row ? importResult(row) : notFound()
      })
      scoped.post('/draft-imports/:id/commit', async (request, reply) => {
        const auth = access(request)
        const intent = id(request)
        const input = parseSnapshot(request.body)
        ensureSchema(request, input.schemaVersion, true)
        return respond(reply, await operation(pool, auth, key(request), ['commit-import', intent, input], async db => {
          const { rows: [row] } = await db.query<Import>(`
            SELECT * FROM cabinet_draft_imports WHERE owner_id=$1 AND id=$2 FOR UPDATE`, [auth.accountId, intent])
          if (!row) return notFound()
          if (row.result_project_id) return ok(importResult(row))
          const head = await publishNew(db, auth, input, { kind: 'draft-import', id: intent })
          await db.query('UPDATE cabinet_draft_imports SET result_project_id=$2 WHERE id=$1', [intent, head.projectId])
          return ok(importResult({ ...row, result_project_id: head.projectId }), 201)
        }))
      })
      scoped.post('/project-forks', async (request, reply) => {
        const auth = access(request)
        const input = parse(forkBody, request.body)
        return respond(reply, await operation(pool, auth, key(request), ['fork', input], async db => {
          await requireProject(db, auth, input.originalId)
          if (!(await db.query('SELECT 1 FROM cabinet_projects WHERE owner_id=$1 AND id=$2',
            [auth.accountId, input.originalId])).rowCount) return notFound()
          const forkId = randomUUID()
          await db.query('INSERT INTO cabinet_project_forks(id,owner_id,original_id,project_name) VALUES ($1,$2,$3,$4)',
            [forkId, auth.accountId, input.originalId, input.projectName])
          return ok({ forkId }, 201)
        }))
      })
      scoped.post('/project-forks/:id/commit', async (request, reply) => {
        const auth = access(request)
        const intent = id(request)
        const input = parseSnapshot(request.body)
        ensureSchema(request, input.schemaVersion, true)
        return respond(reply, await operation(pool, auth, key(request), ['commit-fork', intent, input], async db => {
          const { rows: [row] } = await db.query<Fork>(`
            SELECT * FROM cabinet_project_forks WHERE owner_id=$1 AND id=$2 FOR UPDATE`, [auth.accountId, intent])
          if (!row) return notFound()
          if (row.result_project_id) return ok({ projectId: row.result_project_id })
          await requireProject(db, auth, row.original_id)
          if (input.projectName !== row.project_name) return conflict('ForkNameMismatch')
          const head = await publishNew(db, auth, input, { kind: 'project-fork', id: intent }, row.original_id)
          await db.query('UPDATE cabinet_project_forks SET result_project_id=$2 WHERE id=$1', [intent, head.projectId])
          return ok({ projectId: head.projectId }, 201)
        }))
      })
}
