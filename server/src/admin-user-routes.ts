import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { proEnd } from '../../src/cabinet/pro-term'
import { CabinetError, conflict, parse } from './contracts'
import { transaction } from './db'
import type { Session } from './auth'
import { challengeBody } from './login'
import type { CabinetOptions } from './app'

export function registerAdminUsers(scoped: FastifyInstance, options: CabinetOptions,
  access: (request: FastifyRequest) => Session, isAdmin: (email: string, verified: boolean) => boolean
) {
  const { pool } = options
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
}
