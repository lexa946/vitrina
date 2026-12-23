import { receiptService, type SendReceipt } from './receipts'
import { billing, type Gateway } from './billing'
import { z } from 'zod'
import { registerAdminUsers } from './admin-user-routes'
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
  sendReceipt?:SendReceipt
  remind?: (email:string,end:Date) => Promise<void>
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
  // Per-account limits also work when a reverse proxy hides client IP addresses.
  const mutations=new Map<string,number[]>()
  const clearLimits=setInterval(()=>{
    const cutoff=Date.now()-60000
    for(const [key,times] of mutations) if(times[times.length-1]<=cutoff)mutations.delete(key)
  },60000).unref()
  app.addHook('onClose',async()=>{clearInterval(clearLimits)})
  const payments = billing(pool, origin, options.gateway, options.remind)
  const receipts=receiptService(pool,options.gateway?.mode==='live',options.sendReceipt)
  if (options.gateway) {
    let running: Promise<void> | undefined
    const timer = setInterval(() => {
      running ??= Promise.allSettled([payments.tick(),payments.retry(),receipts.tick()]).then(results=>{
        if(results.some(r=>r.status==='rejected')) console.warn('Billing worker failed')
      }).finally(()=>{running=undefined})
    }, 60000).unref()
    let scan:Promise<void>|undefined
    const reconcile=()=>{
      if(options.gateway?.list) scan??=payments.scan().then(()=>{},()=>console.warn('Payment reconciliation failed')).finally(()=>{scan=undefined})
    }
    app.addHook('onReady',async()=>{reconcile()})
    const interval=setInterval(reconcile,6*3600000).unref()
    app.addHook('onClose', async () => { clearInterval(timer); clearInterval(interval); await Promise.all([running,scan]) })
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
    api.post('/billing/webhook',async request=>payments.webhook(request.body))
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
        const route=request.routeOptions.url
        if(request.method==='POST' && route && (route==='/api/v1/billing'||route.startsWith('/api/v1/admin/billing/'))){
          const key=session.accountId+':'+route
          const now=Date.now()
          const times=(mutations.get(key)??[]).filter(t=>t>now-60000)
          const limit=route==='/api/v1/billing'?10:30
          if(times.length>=limit)throw new CabinetError(429,'BillingRateLimited')
          mutations.set(key,[...times,now])
        }
        sessions.set(request, session)
      })
      payments.register(scoped,access)
      receipts.register(scoped,access)
      registerAdminUsers(scoped, options, access, isAdmin)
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
