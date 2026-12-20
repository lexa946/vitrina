import { billing, type Gateway } from './billing'
import { z } from 'zod'
import { proEnd } from '../../src/cabinet/pro-term'
import { adminAccess, registerAdmin } from './admin'
import { randomUUID } from 'node:crypto'
import { type S3Client } from '@aws-sdk/client-s3'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { inputLimits } from '../../src/rendering/images'
import { checkMutation, checkSession, readSession, sessionCookie, type Session } from './auth'
import { CabinetError, conflict, idParams, parse, uuid } from './contracts'
import { transaction } from './db'
import { deleteAccount } from './delete-account'
import { challengeBody, registerLogin } from './login'
import { collectCabinetObjects, publishDeletionJobs } from './jobs'
import { registerProjectRoutes } from './project-routes'
import { registerUploadRoutes } from './upload-routes'
import { registerWorkflowRoutes } from './workflow-routes'

export type CabinetOptions = {
  pool: Pool; client: S3Client; bucket: string; origin: string
  remind?: (email:string,end:Date,auto:boolean) => Promise<void>
  gateway?: Gateway; localTestAuth?: boolean; adminEmails?: string; analyticsSecret?: string
  sendCode?: import('./mailer').SendCode; loginSecret?: string; journalBucket?: string; editorV2Write?: boolean
  afterCommit?: (request: FastifyRequest, reply: FastifyReply) => void
}
const accountHeader = 'x-skrinpak-account'

export function createCabinet(options: CabinetOptions) {
  const { pool, client, bucket, origin } = options
  if (new URL(origin).origin !== origin) throw Error('Expected a canonical application origin')
  const store = { client, bucket }
  const app = Fastify({ logger: false, bodyLimit: 160 * 1024, requestIdHeader: false, genReqId: () => randomUUID() })
  const isAdmin = adminAccess(options)
  const payments = billing(pool, origin, options.gateway, options.remind)
  if (options.gateway) {
    let running: Promise<void> | undefined
    const timer = setInterval(() => {
      running ??= payments.tick().catch(() => console.warn('Billing worker failed')).finally(() => { running = undefined })
    }, 60000).unref()
    app.addHook('onClose', async () => { clearInterval(timer); await running })
  }
  registerAdmin(app, options, isAdmin)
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
    if (options.loginSecret) registerLogin(api, pool, origin, options.loginSecret, options.sendCode, isAdmin)
    api.get('/session', async request => {
      const current = await readSession(pool, request)
      return { account: current ? { id: current.accountId, isPro: current.isPro, proExpiresAt: current.proExpiresAt, email: current.email, isAdmin: isAdmin(current.email, current.emailVerified) } : null,
        ...(current ? { csrf: current.csrf } : {}), testMode: Boolean(options.loginSecret && !options.sendCode) }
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
    api.post('/billing/webhook', async request => {
      const { event, object } = parse(z.object({ event:z.string(), object:z.object({
        id:z.string(), payment_id:z.string().optional()
      }) }), request.body, 'InvalidNotification')
      const provider = event === 'refund.succeeded' ? object.payment_id : object.id
      const { rows:[p] } = await pool.query('SELECT account_id,id FROM pro_payments WHERE provider_id=$1',[provider])
      if (p) await payments.sync(p.account_id,p.id)
      return { ok:true }
    })
    api.register(async scoped => {
      const sessions = new WeakMap<FastifyRequest, Session>()
      const access = (request: FastifyRequest) => sessions.get(request)!
      const id = (request: FastifyRequest) => parse(idParams, request.params, 'InvalidId').id
      const key = (request: FastifyRequest) => parse(uuid, request.headers['idempotency-key'], 'InvalidOperationKey')
      const ensureSchema = (request: FastifyRequest, version: number, write = false) => {
        if (version < 2) return
        if (request.headers['x-skrinpak-snapshot-schema'] !== '2') conflict('ClientUpgradeRequired')
        if (write && options.editorV2Write === false) conflict('EditorWriteDisabled')
      }
      scoped.addHook('onRequest', async request => {
        const session = await readSession(pool, request)
        if (!session) throw new CabinetError(401, 'SignInRequired')
        if (request.headers[accountHeader] !== session.accountId) conflict('AccountChanged')
        if (request.method !== 'GET' && request.method !== 'HEAD') checkMutation(request, session, origin)
        session.isAdmin = isAdmin(session.email, session.emailVerified)
        sessions.set(request, session)
      })
      payments.register(scoped,access)
      scoped.get('/admin/users', async request => {
        if (!access(request).isAdmin) throw new CabinetError(404, 'NotFound')
        const { q, plan, page, order } = parse(z.strictObject({
          q: z.string().trim().max(254).default(''),
          plan: z.enum(['all', 'free', 'pro']).default('all'),
          page: z.coerce.number().int().min(1).max(10000000).default(1),
          order: z.enum(['asc', 'desc']).default('desc'),
        }), request.query)
        const admins = (options.adminEmails ?? '').split(';').map(email => email.trim().toLowerCase()).filter(email => isAdmin(email, true))
        const size = 20
        const direction = order === 'asc' ? 'ASC' : 'DESC'
        const { rows } = await pool.query(`
          SELECT a.id, a.email, a.created_at AS "createdAt", cabinet_pro_active(a.is_pro,a.pro_expires_at) AS "isPro", a.pro_expires_at AS "proExpiresAt",
            a.email = ANY($1::text[]) AS "isAdmin", count(*) OVER()::int AS total,
            (SELECT count(*)::int FROM cabinet_projects p WHERE p.owner_id=a.id AND p.deleted_at IS NULL) AS projects
          FROM cabinet_accounts a
          WHERE strpos(lower(a.email), lower($2)) > 0
            AND ($3::boolean IS NULL OR (cabinet_pro_active(a.is_pro,a.pro_expires_at) OR a.email = ANY($1::text[])) = $3)
          ORDER BY a.created_at ${direction}, a.id ${direction} LIMIT $4 OFFSET $5`,
          [admins, q, plan === 'all' ? null : plan === 'pro', size, (page - 1) * size])
        return { users: rows.map(({ total, ...user }) => user), total: rows[0]?.total ?? 0, size }
      })
      scoped.put('/admin/subscription', async request => {
        if (!access(request).isAdmin) throw new CabinetError(404, 'NotFound')
        const { email, isPro, days, months, extendFrom } = parse(challengeBody.extend({
          isPro: z.boolean(), days: z.number().int().min(1).max(3650).optional(),
          months: z.union([z.literal(1), z.literal(3), z.literal(6), z.literal(12)]).optional(),
          extendFrom: z.iso.datetime().optional(),
        }), request.body, 'InvalidSubscription')
        if ((days && months) || (!isPro && (days || months || extendFrom))) throw new CabinetError(422, 'InvalidSubscription')
        if (isAdmin(email, true)) throw new CabinetError(409, 'AdminAccount')
        return transaction(pool, async db => {
          const { rows: [user] } = await db.query(
            'SELECT id, email, is_pro, pro_expires_at FROM cabinet_accounts WHERE email=$1 FOR UPDATE', [email.toLowerCase()])
          if (!user) throw new CabinetError(404, 'AccountNotFound')
          if ((await db.query("SELECT FROM pro_payments WHERE account_id=$1 AND status='pending'",[user.id])).rowCount)
            conflict('PaymentPending')
          const previous = user.pro_expires_at?.getTime()
          if (extendFrom && (!user.is_pro || previous !== Date.parse(extendFrom))) conflict('SubscriptionChanged')
          const now = Date.now()
          const proExpiresAt = proEnd(extendFrom ? Math.max(now, previous) : now, { days, months })
          await db.query('UPDATE cabinet_accounts SET is_pro=$1, pro_expires_at=$2, renewal_method=NULL WHERE id=$3', [isPro, proExpiresAt, user.id])
          return { email: user.email, isPro, proExpiresAt }
        })
      })
      scoped.delete('/account', async (request, reply) => {
        const current = access(request)
        const { email } = parse(challengeBody, request.body, 'InvalidEmail')
        if (email !== current.email) throw new CabinetError(422, 'ConfirmationMismatch')
        if (!options.journalBucket) throw new CabinetError(503, 'DeletionUnavailable')
        await deleteAccount(pool, client, options.journalBucket, current)
        return reply.code(204).header('Set-Cookie', sessionCookie('', 0)).send()
      })
      scoped.get('/account', async request => {
        const { rows } = await pool.query(
          'SELECT count(*)::int AS projects FROM cabinet_projects WHERE owner_id=$1 AND deleted_at IS NULL',
          [access(request).accountId])
        return rows[0]
      })
      scoped.post('/auth/logout-all', async (request, reply) => {
        const current = access(request)
        await transaction(pool, async db => {
          await db.query('SELECT token_hash FROM cabinet_sessions WHERE account_id=$1 ORDER BY token_hash FOR UPDATE', [current.accountId])
          await checkSession(db, current)
          await db.query('UPDATE cabinet_sessions SET revoked_at=now() WHERE account_id=$1 AND revoked_at IS NULL', [current.accountId])
        })
        return reply.code(204).header('Set-Cookie', sessionCookie('', 0)).send()
      })
      registerProjectRoutes(scoped, { pool, store, access, id, key, ensureSchema, journalBucket: options.journalBucket, afterCommit: options.afterCommit })
      registerUploadRoutes(scoped, { pool, store, access, id })
      registerWorkflowRoutes(scoped, { pool, access, id, key, ensureSchema })
    })
  }, { prefix: '/api/v1' })
  return app
}
