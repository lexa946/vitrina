import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import type { Session } from './auth'
import { conflict, createProjectBody, draftImportBody, forkBody, notFound, parse, parseSnapshot } from './contracts'
import { operation } from './operations'
import { checkProjectName, publishNew, type Head } from './projects'
import { ok, respond } from './route-responses'

type Import = { id: string; local_revision: number; result_project_id: string | null }
const importResult = (row: Import) => ({ importId: row.id, localRevision: row.local_revision, projectId: row.result_project_id })
type Fork = { id: string; original_id: string; project_name: string; result_project_id: string | null }
type Creation = Omit<Fork, 'original_id'> & { template: Head['snapshot']['template'] }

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
          const head = await publishNew(db, auth.accountId, input, { kind: 'draft-import', id: intent })
          await db.query('UPDATE cabinet_draft_imports SET result_project_id=$2 WHERE id=$1', [intent, head.projectId])
          return ok(importResult({ ...row, result_project_id: head.projectId }), 201)
        }))
      })
      scoped.post('/project-forks', async (request, reply) => {
        const auth = access(request)
        const input = parse(forkBody, request.body)
        return respond(reply, await operation(pool, auth, key(request), ['fork', input], async db => {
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
          if (input.projectName !== row.project_name) return conflict('ForkNameMismatch')
          const head = await publishNew(db, auth.accountId, input, { kind: 'project-fork', id: intent }, row.original_id)
          await db.query('UPDATE cabinet_project_forks SET result_project_id=$2 WHERE id=$1', [intent, head.projectId])
          return ok({ projectId: head.projectId }, 201)
        }))
      })
      scoped.post('/project-creations', async (request, reply) => {
        ensureSchema(request, 2, true)
        const auth = access(request)
        const input = parse(createProjectBody, request.body)
        return respond(reply, await operation(pool, auth, key(request), ['create-intent', input], async db => {
          await checkProjectName(db, auth.accountId, input.projectName)
          const creationId = randomUUID()
          await db.query('INSERT INTO cabinet_project_creations(id,owner_id,project_name,template) VALUES ($1,$2,$3,$4)',
            [creationId, auth.accountId, input.projectName, JSON.stringify(input.template)])
          return ok({ creationId, projectId: null }, 201)
        }))
      })
      scoped.get('/project-creations/:id', async request => {
        ensureSchema(request, 2)
        const { rows: [row] } = await pool.query<Creation>(
          'SELECT * FROM cabinet_project_creations WHERE owner_id=$1 AND id=$2', [access(request).accountId, id(request)])
        return row ? { creationId: row.id, projectId: row.result_project_id } : notFound()
      })
      scoped.post('/project-creations/:id/commit', async (request, reply) => {
        ensureSchema(request, 2, true)
        const auth = access(request)
        const intent = id(request)
        const input = parseSnapshot(request.body)
        return respond(reply, await operation(pool, auth, key(request), ['commit-creation', intent, input], async db => {
          const { rows: [row] } = await db.query<Creation>(
            'SELECT * FROM cabinet_project_creations WHERE owner_id=$1 AND id=$2 FOR UPDATE', [auth.accountId, intent])
          if (!row) return notFound()
          if (row.result_project_id) return ok({ creationId: intent, projectId: row.result_project_id })
          if (!input.frames.length || input.projectName !== row.project_name || input.template.id !== row.template.id ||
            input.template.version !== row.template.version) return conflict('CreationSnapshotMismatch')
          const head = await publishNew(db, auth.accountId, input, { kind: 'project-creation', id: intent })
          await db.query('UPDATE cabinet_project_creations SET result_project_id=$2 WHERE id=$1', [intent, head.projectId])
          return ok({ creationId: intent, projectId: head.projectId }, 201)
        }))
      })
}
