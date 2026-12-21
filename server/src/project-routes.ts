import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { supportsSchemaV1 } from '../../src/templates/template-registry'
import type { Session } from './auth'
import { CabinetError, conflict, createProjectBody, exportBody, fileParams, listQuery, notFound,
  parse, parseSnapshot, renameBody, revision } from './contracts'
import { requireProject, checkStoredProject } from './project-access'
import { operation } from './operations'
import { createProject, listProjects, markExport, matchHead, projectRow, publishHead, publishNew,
  readFile, readProject, requireTemplate } from './projects'
import { expectedRevision as expected, headResponse, ok, respond } from './route-responses'
import { objectStream, type Store } from './uploads'

export function registerProjectRoutes(scoped: FastifyInstance, { pool, store, access, id, key, ensureSchema,
  journalBucket, afterCommit }: {
  pool: Pool; store: Store
  access: (request: FastifyRequest) => Session
  id: (request: FastifyRequest) => string
  key: (request: FastifyRequest) => string
  ensureSchema: (request: FastifyRequest, version: number, write?: boolean) => void
  journalBucket?: string
  afterCommit?: (request: FastifyRequest, reply: FastifyReply) => void
}) {
      scoped.get('/projects', async request => {
        const { limit, cursor, order } = parse(listQuery, request.query, 'InvalidPage')
        const page = await listProjects(pool, access(request), limit, cursor, order)
        if (page.projects.some(card => !supportsSchemaV1(card.template.id))) ensureSchema(request, 2)
        return page
      })
      scoped.get('/projects/:id', async (request, reply) => {
        await requireProject(pool, access(request), id(request))
        const head = await readProject(pool, access(request).accountId, id(request))
        requireTemplate(access(request), head.snapshot)
        ensureSchema(request, head.snapshot.schemaVersion)
        return headResponse(reply, head)
      })
      scoped.get('/projects/:id/revisions/:revision/files/:assetId', async (request, reply) => {
        const input = parse(fileParams, request.params, 'InvalidId')
        await requireProject(pool, access(request), input.id)
        const file = await readFile(pool, access(request).accountId, input.id, parse(revision, Number(input.revision)), input.assetId)
        return reply.type(file.mime).header('Content-Length', file.bytes).send(await objectStream(store, file.object_key, file.bytes))
      })
      scoped.post('/projects', async (request, reply) => {
        const auth = access(request)
        const input = parse(createProjectBody, request.body)
        if (!supportsSchemaV1(input.template.id)) ensureSchema(request, 2, true)
        const result = await operation(pool, auth, key(request), ['create', input],
          async db => ok(await createProject(db, auth, input), 201))
        return headResponse(reply, result.body, result.status)
      })
      scoped.put('/projects/:id/head', async (request, reply) => {
        const auth = access(request)
        const project = id(request)
        const head = expected(request)
        const input = parseSnapshot(request.body)
        ensureSchema(request, input.schemaVersion, true)
        const result = await operation(pool, auth, key(request), ['head', project, head, input], async db => {
          await requireProject(db, auth, project)
          const row = await projectRow(db, auth.accountId, project, true)
          ensureSchema(request, row.snapshot.schemaVersion)
          if (input.schemaVersion < row.snapshot.schemaVersion) return conflict('ClientUpgradeRequired')
          matchHead(row, head)
          requireTemplate(auth, input)
          return ok(await publishHead(db, auth.accountId, row, input))
        })
        afterCommit?.(request, reply)
        if (reply.sent) return
        return headResponse(reply, result.body)
      })
      scoped.patch('/projects/:id', async (request, reply) => {
        const auth = access(request)
        const project = id(request)
        const head = expected(request)
        const { projectName } = parse(renameBody, request.body)
        const result = await operation(pool, auth, key(request), ['rename', project, head, projectName], async db => {
          await requireProject(db, auth, project)
          const row = await projectRow(db, auth.accountId, project, true)
          ensureSchema(request, row.snapshot.schemaVersion, true)
          matchHead(row, head)
          return ok(await publishHead(db, auth.accountId, row, { ...row.snapshot, projectName }))
        })
        return headResponse(reply, result.body)
      })
      scoped.post('/projects/:id/duplicate', async (request, reply) => {
        const auth = access(request)
        const project = id(request)
        const head = expected(request)
        const { projectName } = parse(renameBody, request.body)
        return respond(reply, await operation(pool, auth, key(request), ['duplicate', project, head, projectName], async db => {
          await requireProject(db, auth, project)
          const row = await projectRow(db, auth.accountId, project, true)
          ensureSchema(request, row.snapshot.schemaVersion, true)
          matchHead(row, head)
          const frames = row.snapshot.frames.map(frame => ({ ...frame, id: randomUUID() }))
          return ok(await publishNew(db, auth, { ...row.snapshot, projectName, frames },
            { kind: 'project', id: project }, project), 201)
        }))
      })
      scoped.post('/projects/:id/exports', async (request, reply) => {
        const auth = access(request)
        const project = id(request)
        const input = parse(exportBody, request.body)
        return respond(reply, await operation(pool, auth, key(request), ['export', project, input], async db => {
          await requireProject(db, auth, project)
          return ok(await markExport(db, auth, project, input.revision, input.renderRevision))
        }))
      })
      scoped.delete('/projects/:id', async (request, reply) => {
        if (!journalBucket) throw new CabinetError(503, 'DeletionUnavailable')
        const auth = access(request)
        const project = id(request)
        const revision = expected(request)
        const operationId = key(request)
        return respond(reply, await operation(pool, auth, operationId, ['delete', project, revision], async db => {
          // Deletion requires ownership and a current revision, even after PRO expires.
          matchHead(await projectRow(db, auth.accountId, project, true), revision)
          await db.query('UPDATE cabinet_projects SET pending_delete=$2 WHERE id=$1 AND owner_id=$3', [project, operationId, auth.accountId])
          return ok({ operationId, state: 'pending' }, 202)
        }))
      })
      scoped.get('/operations/:id', async request => {
        const { rows: [row] } = await pool.query<{ result: unknown }>(
          'SELECT result FROM cabinet_operations WHERE owner_id=$1 AND key=$2', [access(request).accountId, id(request)])
        await checkStoredProject(pool, access(request), row?.result)
        return row ? row.result : notFound()
      })
}
