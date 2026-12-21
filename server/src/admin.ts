import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { CabinetOptions } from './app'
import { getCookie, hash, readSession } from './auth'
import { pageEvents, seriesEvents } from '../../src/analytics-events'
import { templateIds } from '../../src/templates/template-registry'
import { overview } from './report'

export const eventSchema = z.union([
  z.strictObject({ id: z.uuidv4(), kind: z.enum(pageEvents) }),
  z.strictObject({ id: z.uuidv4(), kind: z.enum(seriesEvents), series: z.uuidv4(), template: z.enum(templateIds) }),
])
const cookie = '__Host-skrinpak-visitor'
const lifetime = 90 * 86400
const missing = '<!doctype html><html lang="ru"><meta charset="utf-8"><title>404 — Страница не найдена</title><h1>404</h1><p>Страница не найдена</p><a href="/">На главную</a></html>'

export function adminAccess(options: CabinetOptions) {
  const { origin } = options
  const localTest = options.localTestAuth && !options.sendCode && options.loginSecret &&
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)
  const emails = new Set((options.adminEmails ?? '').split(';').map(s => s.trim().toLowerCase()).filter(Boolean))
  return (email: string, verified: boolean) =>
    Boolean((localTest || (options.sendCode && verified)) && emails.has(email.toLowerCase()))
}

export function registerAdmin(app: FastifyInstance, options: CabinetOptions, isAdmin: ReturnType<typeof adminAccess>) {
  const { pool, origin, analyticsSecret: secret } = options
  const limits = new Map<string, number>()
  const reset = setInterval(() => limits.clear(), 60000)
  reset.unref()
  const cleanup = setInterval(() => {
    void pool.query("DELETE FROM analytics_events WHERE occurred < now()-interval '90 days'").catch(() => {
      console.error('Analytics retention cleanup failed')
    })
  }, 3600000)
  cleanup.unref()
  app.addHook('onClose', async () => { clearInterval(reset); clearInterval(cleanup) })
  function allowed(key: string, max: number) {
    const n = limits.get(key) ?? 0
    if (n >= max || (!n && limits.size >= 30000)) return false
    limits.set(key, n + 1)
    return true
  }
  async function admin(request: FastifyRequest) {
    if (request.headers['sec-fetch-site'] === 'cross-site' ||
        (request.headers.origin && request.headers.origin !== origin)) return null
    const session = await readSession(pool, request)
    return session && isAdmin(session.email, session.emailVerified) ? session : null
  }
  for (const path of ['/admin', '/api/v1/admin/overview']) {
    const html = path === '/admin'
    app.get(path, async (request, reply) => {
      reply.header('Cache-Control', 'private, no-store').header('X-Content-Type-Options', 'nosniff')
        .header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
        .header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'")
      const session = await admin(request)
      if (!session) return html ? reply.code(404).type('text/html').send(missing) : reply.code(404).send({ code: 'NotFound' })
      // Nginx serves the same built application as /projects only after authorization.
      if (html) return reply.type('text/html; charset=utf-8').header('X-Accel-Redirect', '/index.html').send('')
      if (!allowed('admin:'+session.accountId, 30)) return reply.code(429).send()
      const query = z.strictObject({ days: z.enum(['1','7','30']).default('7') }).safeParse(request.query)
      if (!query.success) return reply.code(400).send({ code: 'InvalidPeriod' })
      const days = Number(query.data.days)
      const report = await overview(pool, days)
      return { ...report, enabled: Boolean(secret && secret.length >= 32) }
    })
  }

  if (!secret || secret.length < 32) return
  const sign = (value: string) => createHmac('sha256', secret).update(value).digest('base64url')
  function visitor(request: FastifyRequest) {
    const token = getCookie(request, cookie)
    if (!token || !/^[a-f0-9-]{36}\.\d{13}\.[\w-]{43}$/.test(token)) return
    const [id, expires, signature] = token.split('.')
    if (+expires > Date.now() && timingSafeEqual(Buffer.from(signature), Buffer.from(sign(id+'.'+expires)))) return id
  }
  app.register(async api => {
    api.setErrorHandler((_error, _request, reply) => reply.code(400).send())
    api.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control','no-store')
      if (request.headers.origin !== origin || request.headers['x-skrinpak-metrics'] !== '1' ||
          (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')) {
        return reply.code(403).send()
      }
    })
    api.post('/start', { bodyLimit: 256 }, async (request, reply) => {
      if (!visitor(request)) {
        if (!allowed('start', 600)) return reply.code(429).send()
        const value = randomUUID()+'.'+(Date.now()+lifetime*1000)
        reply.header('Set-Cookie', cookie+'='+value+'.'+sign(value)+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+lifetime)
      }
      return reply.code(204).send()
    })
    api.post('/events', { bodyLimit: 1024 }, async (request, reply) => {
      const id = visitor(request)
      if (!id) return reply.code(403).send()
      if (!allowed(id, 90) || !allowed('events', 6000)) return reply.code(429).send()
      const body = eventSchema.safeParse(request.body)
      if (!body.success) return reply.code(400).send()
      const event = body.data
      const project = 'series' in event ? event : null
      const session = project ? await readSession(pool, request) : null
      await pool.query(`INSERT INTO analytics_events(visitor,event_id,kind,series,template,actor)
        VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
        [hash(id), event.id, event.kind, project && hash('series:'+project.series), project?.template,
          session && hash('account:'+session.accountId)])
      return reply.code(204).send()
    })
  }, { prefix: '/api/v1/analytics' })
}
