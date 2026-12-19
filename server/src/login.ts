import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import { CabinetError, parse, uuid } from './contracts'
import { getCookie, hash, sessionCookie } from './auth'
import { transaction } from './db'

export const challengeBody = z.strictObject({ email: z.string().trim().max(254).pipe(z.email()) })
export const verifyBody = z.strictObject({ challengeId: uuid, code: z.string().regex(/^[0-9]{6}$/) })
const temporaryCookie = '__Host-skrinpak-login'
const temporary = (token: string, age: number) =>
  `${temporaryCookie}=${token}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}`
const randomToken = () => randomBytes(32).toString('base64url')
const tokenFormat = /^[A-Za-z0-9_-]{43}$/
const invalidCode = () => new CabinetError(422, 'InvalidOrExpiredCode')

export function registerLogin(app: FastifyInstance, pool: Pool, origin: string, secret: string, sendCode?: import('./mailer').SendCode,
  isAdmin: (email: string, verified: boolean) => boolean = () => false) {
  const parsed = new URL(origin)
  if (!['http:', 'https:'].includes(parsed.protocol) ||
      (parsed.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)) || secret.length < 32) {
    throw Error('Login requires HTTPS outside localhost and a 32-byte secret')
  }
  const hmac = (id: string, code: string) => createHmac('sha256', secret).update(id).update(':').update(code).digest('hex')
  const requireOrigin = (request: FastifyRequest) => {
    if (request.headers.origin !== origin) throw new CabinetError(403, 'OriginRejected')
  }
  app.post('/auth/challenges', async (request, reply) => {
    requireOrigin(request)
    const { email: input } = parse(challengeBody, request.body, 'InvalidEmail')
    const at = input.lastIndexOf('@')
    const email = input.slice(0, at) + input.slice(at).toLowerCase()
    const cookie = getCookie(request, temporaryCookie)
    const login = cookie && tokenFormat.test(cookie) ? cookie : randomToken()
    const challengeId = randomUUID()
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    const remaining = await transaction(pool, async db => {
      for (const key of [`email:${email}`, `ip:${request.ip}`].sort()) {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 745812))', [key])
      }
      const { rows: [limits] } = await db.query<{ email_count: number; ip_count: number; wait: number }>(`
        SELECT count(*) FILTER(WHERE email=$1)::int AS email_count,
          count(*) FILTER(WHERE client_ip=$2::inet)::int AS ip_count,
          coalesce(ceil(extract(epoch FROM max(created_at) FILTER(WHERE email=$1)+interval '60 seconds'-now())),0)::int AS wait
        FROM cabinet_login_challenges WHERE created_at>now()-interval '1 hour' AND (email=$1 OR client_ip=$2::inet)`,
      [email, request.ip])
      if (limits.email_count >= 5 || limits.ip_count >= 30) return 3600
      if (limits.wait > 0) return limits.wait
      await db.query('UPDATE cabinet_login_challenges SET consumed_at=now() WHERE email=$1 AND consumed_at IS NULL', [email])
      await db.query(`
        INSERT INTO cabinet_login_challenges(id,email,client_ip,login_hash,code_hash,expires_at)
        VALUES ($1,$2,$3,$4,$5,now()+interval '10 minutes')`,
      [challengeId, email, request.ip, hash(login), hmac(challengeId, code)])
      return 0
    })
    if (remaining) {
      reply.header('Retry-After', remaining)
      throw new CabinetError(429, 'RetryLater', { retryAfter: remaining })
    }
    if (sendCode) {
      try {
        await sendCode(email, code)
      } catch {
        await pool.query('UPDATE cabinet_login_challenges SET consumed_at=now() WHERE id=$1', [challengeId])
        throw new CabinetError(503, 'EmailDeliveryFailed', { retryAfter: 60 })
      }
    }
    return reply.header('Set-Cookie', temporary(login, 600)).code(201).send({ challengeId, resendAfter: 60, ...(sendCode ? {} : { testCode: code }) })
  })

  app.post('/auth/verify', async (request, reply) => {
    requireOrigin(request)
    const { challengeId, code } = parse(verifyBody, request.body, 'InvalidOrExpiredCode')
    const cookie = getCookie(request, temporaryCookie)
    if (!cookie || !tokenFormat.test(cookie)) throw invalidCode()
    const token = randomToken()
    const csrf = randomToken()
    const current = getCookie(request)
    const account = await transaction(pool, async db => {
      const { rows: [row] } = await db.query<{ email: string; code_hash: string }>(`
        SELECT email,code_hash FROM cabinet_login_challenges WHERE id=$1 AND login_hash=$2 AND
          consumed_at IS NULL AND expires_at>now() AND attempts<5 FOR UPDATE`, [challengeId, hash(cookie)])
      if (!row) return null
      await db.query('UPDATE cabinet_login_challenges SET attempts=attempts+1 WHERE id=$1', [challengeId])
      if (!timingSafeEqual(Buffer.from(row.code_hash, 'hex'), Buffer.from(hmac(challengeId, code), 'hex'))) return null
      await db.query('UPDATE cabinet_login_challenges SET consumed_at=now() WHERE id=$1', [challengeId])
      if (current && tokenFormat.test(current)) {
        await db.query('UPDATE cabinet_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [hash(current)])
      }
      const { rows: [identity] } = await db.query<{ id: string; email: string }>(`
        INSERT INTO cabinet_accounts(id,email) VALUES ($1,$2) ON CONFLICT(email) DO UPDATE SET email=excluded.email
        RETURNING id,email,cabinet_pro_active(is_pro,pro_expires_at) AS "isPro", pro_expires_at AS "proExpiresAt"`, [randomUUID(), row.email])
      await db.query('INSERT INTO cabinet_sessions(token_hash,account_id,csrf,email_verified) VALUES ($1,$2,$3,$4)', [hash(token), identity.id, csrf, Boolean(sendCode)])
      return identity
    })
    if (!account) throw invalidCode()
    return reply.header('Set-Cookie', [temporary('', 0), sessionCookie(token, 30 * 86400)]).send({ account: { ...account, isAdmin: isAdmin(account.email, Boolean(sendCode)) }, csrf, testMode: !sendCode })
  })
}
