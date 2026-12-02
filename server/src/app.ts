import { randomUUID } from 'node:crypto'
import { type S3Client } from '@aws-sdk/client-s3'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { inputLimits } from '../../src/images'
import { isLegacyTemplate } from '../../src/template-registry'
import { checkMutation, checkSession, readSession, sessionCookie, type Session } from './auth'
import {
  CabinetError, conflict, createProjectBody, draftImportBody, exportBody, fileParams, forkBody, idParams,
  listQuery, notFound, parse, parseSnapshot, renameBody, revision, uploadBody, uuid,
} from './contracts'
import { transaction } from './db'
import { registerTestLogin } from './login'
import { collectCabinetObjects, publishDeletionJobs } from './jobs'
import { accountTransaction, operation, type Result } from './operations'
import {
  createProject, listProjects, markExport, matchHead, projectRow, publishHead, publishNew, readFile, readProject, type Head,
} from './projects'
import { beginUpload, objectStream, readUpload, storeUpload } from './uploads'

export type CabinetOptions = {
  pool: Pool; client: S3Client; bucket: string; origin: string
  testLoginSecret?: string; journalBucket?: string; editorV2Write?: boolean
  afterCommit?: (request: FastifyRequest, reply: FastifyReply) => void
}
const accountHeader = 'x-vitrina-account'

function expected(request: FastifyRequest) {
  const raw = request.headers['if-match']
  const match = typeof raw === 'string' && /^"([1-9][0-9]{0,9})"$/.exec(raw)
  if (!match) throw new CabinetError(428, 'ExpectedRevisionRequired')
  return parse(revision, Number(match[1]), 'InvalidRevision')
}

const ok = <T>(body: T, status = 200): Result<T> => ({ status, body })
const respond = (reply: FastifyReply, result: Result<unknown>) => reply.code(result.status).send(result.body)
const headResponse = (reply: FastifyReply, head: Head, status = 200) =>
  reply.code(status).header('ETag', `"${head.revision}"`).send(head)
type Import = { id: string; local_revision: number; result_project_id: string | null }
const importResult = (row: Import) => ({ importId: row.id, localRevision: row.local_revision, projectId: row.result_project_id })
type Fork = { id: string; original_id: string; project_name: string; result_project_id: string | null }
type Creation = Omit<Fork, 'original_id'> & { template: Head['snapshot']['template'] }

export function createCabinet(options: CabinetOptions) {
  const { pool, client, bucket, origin } = options
  if (new URL(origin).origin !== origin) throw Error('Expected a canonical application origin')
  const store = { client, bucket }
  const app = Fastify({ logger: false, bodyLimit: 160 * 1024, requestIdHeader: false, genReqId: () => randomUUID() })
  if (options.journalBucket) {
    const jobs = { pool, client, bucket, journalBucket: options.journalBucket }
    let active: Promise<void> | null = null
    let lastCollection = 0
    let timer: ReturnType<typeof setInterval>
    app.addHook('onReady', async () => {
      timer = setInterval(() => {
        if (active) return
        active = (async () => {
          await publishDeletionJobs(jobs)
          if (Date.now() - lastCollection >= 60_000) {
            await collectCabinetObjects(jobs)
            lastCollection = Date.now()
          }
        })().catch(() => { /* Jobs stay recoverable in the database on storage failure. */ }).finally(() => { active = null })
      }, 500)
      timer.unref()
    })
    app.addHook('onClose', async () => { clearInterval(timer); await active })
  }
  app.addContentTypeParser(['application/octet-stream', 'image/png', 'image/jpeg'],
    { parseAs: 'buffer', bodyLimit: inputLimits.bytes }, (_request, body, done) => done(null, body))

  app.register(async api => {
    api.addHook('onRequest', async (_request, reply) => {
      reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff')
    })
    api.setErrorHandler((error: Error & { code?: string }, request, reply) => {
      const body = error instanceof CabinetError ? error :
        error.code === 'FST_ERR_CTP_BODY_TOO_LARGE' ? new CabinetError(413, 'FileTooLarge') :
        error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' ? new CabinetError(415, 'UnsupportedMediaType') :
        error.code?.startsWith('FST_ERR_CTP_INVALID') ? new CabinetError(400, 'InvalidRequest') :
        new CabinetError(503, 'ServiceUnavailable')
      return reply.code(body.status).send({ code: body.code, requestId: request.id, ...body.details })
    })
    if (options.testLoginSecret) registerTestLogin(api, pool, origin, options.testLoginSecret)
    api.get('/session', async request => {
      const current = await readSession(pool, request)
      return { account: current ? { id: current.accountId, email: current.email } : null,
        ...(current ? { csrf: current.csrf } : {}), testMode: Boolean(options.testLoginSecret) }
    })
    api.post('/auth/logout', async (request, reply) => {
      if (request.headers.origin !== origin) throw new CabinetError(403, 'OriginRejected')
      const current = await readSession(pool, request)
      if (current) {
        checkMutation(request, current, origin)
        if (request.headers[accountHeader] !== current.accountId) conflict('AccountChanged')
        await transaction(pool, async db => {
          await checkSession(db, current)
          await db.query('UPDATE cabinet_sessions SET revoked_at=now() WHERE token_hash=$1', [current.tokenHash])
        })
      }
      return reply.code(204).header('Set-Cookie', sessionCookie('', 0)).send()
    })
    api.register(async scoped => {
      const sessions = new WeakMap<FastifyRequest, Session>()
      const access = (request: FastifyRequest) => sessions.get(request)!
      const id = (request: FastifyRequest) => parse(idParams, request.params, 'InvalidId').id
      const key = (request: FastifyRequest) => parse(uuid, request.headers['idempotency-key'], 'InvalidOperationKey')
      const ensureSchema = (request: FastifyRequest, version: number, write = false) => {
        if (version < 2) return
        if (request.headers['x-vitrina-snapshot-schema'] !== '2') conflict('ClientUpgradeRequired')
        if (write && options.editorV2Write === false) conflict('EditorWriteDisabled')
      }
      scoped.addHook('onRequest', async request => {
        const session = await readSession(pool, request)
        if (!session) throw new CabinetError(401, 'SignInRequired')
        if (request.headers[accountHeader] !== session.accountId) conflict('AccountChanged')
        if (request.method !== 'GET' && request.method !== 'HEAD') checkMutation(request, session, origin)
        sessions.set(request, session)
      })
      scoped.get('/projects', async request => {
        const { limit, cursor } = parse(listQuery, request.query, 'InvalidPage')
        const page = await listProjects(pool, access(request).accountId, limit, cursor)
        if (page.projects.some(card => !isLegacyTemplate(card.template.id))) ensureSchema(request, 2)
        return page
      })
      scoped.get('/projects/:id', async (request, reply) => {
        const head = await readProject(pool, access(request).accountId, id(request))
        ensureSchema(request, head.snapshot.schemaVersion)
        return headResponse(reply, head)
      })
      scoped.get('/projects/:id/revisions/:revision/files/:assetId', async (request, reply) => {
        const input = parse(fileParams, request.params, 'InvalidId')
        const file = await readFile(pool, access(request).accountId, input.id, parse(revision, Number(input.revision)), input.assetId)
        return reply.type(file.mime).header('Content-Length', file.bytes).send(await objectStream(store, file.object_key, file.bytes))
      })
      scoped.post('/projects', async (request, reply) => {
        const auth = access(request)
        const input = parse(createProjectBody, request.body)
        if (!isLegacyTemplate(input.template.id)) ensureSchema(request, 2, true)
        const result = await operation(pool, auth, key(request), ['create', input],
          async db => ok(await createProject(db, auth.accountId, input), 201))
        return headResponse(reply, result.body, result.status)
      })
      scoped.put('/projects/:id/head', async (request, reply) => {
        const auth = access(request)
        const project = id(request)
        const head = expected(request)
        const input = parseSnapshot(request.body)
        ensureSchema(request, input.schemaVersion, true)
        const result = await operation(pool, auth, key(request), ['head', project, head, input], async db => {
          const row = await projectRow(db, auth.accountId, project, true)
          ensureSchema(request, row.snapshot.schemaVersion)
          if (input.schemaVersion < row.snapshot.schemaVersion) return conflict('ClientUpgradeRequired')
          matchHead(row, head)
          return ok(await publishHead(db, auth.accountId, row, input))
        })
        options.afterCommit?.(request, reply)
        if (reply.sent) return
        return headResponse(reply, result.body)
      })
      scoped.patch('/projects/:id', async (request, reply) => {
        const auth = access(request)
        const project = id(request)
        const head = expected(request)
        const { projectName } = parse(renameBody, request.body)
        const result = await operation(pool, auth, key(request), ['rename', project, head, projectName], async db => {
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
          const row = await projectRow(db, auth.accountId, project, true)
          ensureSchema(request, row.snapshot.schemaVersion, true)
          matchHead(row, head)
          const frames = row.snapshot.frames.map(frame => ({ ...frame, id: randomUUID() }))
          return ok(await publishNew(db, auth.accountId, { ...row.snapshot, projectName, frames },
            { kind: 'project', id: project }, project), 201)
        }))
      })
      scoped.post('/projects/:id/exports', async (request, reply) => {
        const auth = access(request)
        const project = id(request)
        const input = parse(exportBody, request.body)
        return respond(reply, await operation(pool, auth, key(request), ['export', project, input], async db =>
          ok(await markExport(db, auth.accountId, project, input.revision, input.renderRevision))))
      })
      scoped.delete('/projects/:id', async (request, reply) => {
        if (!options.journalBucket) throw new CabinetError(503, 'DeletionUnavailable')
        const auth = access(request)
        const project = id(request)
        const revision = expected(request)
        const operationId = key(request)
        return respond(reply, await operation(pool, auth, operationId, ['delete', project, revision], async db => {
          matchHead(await projectRow(db, auth.accountId, project, true), revision)
          await db.query('UPDATE cabinet_projects SET pending_delete=$2 WHERE id=$1', [project, operationId])
          return ok({ operationId, state: 'pending' }, 202)
        }))
      })
      scoped.get('/operations/:id', async request => {
        const { rows: [row] } = await pool.query<{ result: unknown }>(
          'SELECT result FROM cabinet_operations WHERE owner_id=$1 AND key=$2', [access(request).accountId, id(request)])
        return row ? row.result : notFound()
      })
      scoped.post('/uploads', async (request, reply) => {
        const auth = access(request)
        const input = parse(uploadBody, request.body, 'InvalidUpload')
        if (input.scopeKind === 'project-creation') ensureSchema(request, 2, true)
        return reply.code(201).send(await accountTransaction(pool, auth, db => beginUpload(db, auth.accountId, input)))
      })
      scoped.get('/uploads/:id', request => readUpload(pool, access(request).accountId, id(request)))
      scoped.put('/uploads/:id/content', { bodyLimit: inputLimits.bytes }, request => {
        if (!Buffer.isBuffer(request.body)) throw new CabinetError(415, 'UnsupportedMediaType')
        return storeUpload(pool, store, access(request), id(request), request.body)
      })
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
    })
  }, { prefix: '/api/v1' })
  return app
}
