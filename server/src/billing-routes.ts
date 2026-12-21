import type { Pool } from 'pg'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CabinetError, parse } from './contracts'
import { transaction } from './db'
import type { Session } from './auth'
import type { BillingReport, BillingHistory } from '../../src/cabinet/billing-contracts'

export function billingRoutes(pool: Pool, enabled: boolean, start: (account: string, consent: boolean) => Promise<unknown>) {
  return function register(api: FastifyInstance, access: (r: FastifyRequest) => Session) {
    api.post('/billing', async r => {
      const s = access(r)
      if (s.isAdmin) throw new CabinetError(409,'AdminAccount')
      return start(s.accountId,parse(z.strictObject({ consent: z.boolean() }),r.body,'InvalidConsent').consent)
    })
    api.delete('/billing/renewal', async r => {
      const account = access(r).accountId
      await transaction(pool, async db => {
        await db.query('UPDATE cabinet_accounts SET renewal_method=NULL WHERE id=$1',[account])
        await db.query("UPDATE pro_payments SET opted_out=true WHERE account_id=$1 AND status='pending' AND consent",[account])
      })
      return { ok:true }
    })
    api.get('/billing', async r => {
      const s = access(r)
      const { rows } = await pool.query<BillingHistory['rows'][number]>(`SELECT id,created_at,status,refunded,recurring,consent, opted_out FROM pro_payments
        WHERE account_id=$1 ORDER BY created_at DESC LIMIT 50`,[s.accountId])
      const account = await pool.query<{ enabled: boolean }>('SELECT renewal_method IS NOT NULL AS enabled FROM cabinet_accounts WHERE id=$1',[s.accountId])
      return { enabled, auto: account.rows[0]?.enabled, rows } satisfies BillingHistory
    })
    api.post('/admin/billing/receipt', async r => {
      if (!access(r).isAdmin) throw new CabinetError(404,'NotFound')
      const { id } = parse(z.object({id:z.uuid()}),r.body,'InvalidPayment')
      await pool.query("UPDATE pro_payments SET receipt_sent=true WHERE id=$1 AND status='succeeded'",[id])
      return {ok:true}
    })
    api.get('/admin/billing', async r => {
      if (!access(r).isAdmin) throw new CabinetError(404,'NotFound')
      const { days } = parse(z.object({days:z.coerce.number().int().min(1).max(366)}),r.query,'InvalidPeriod')
      const { rows } = await pool.query<BillingReport['rows'][number]>(`SELECT email,p.id,p.created_at,status,refunded,recurring,receipt_sent
        FROM pro_payments p JOIN cabinet_accounts a ON a.id=p.account_id
        WHERE p.created_at >= ((now() AT TIME ZONE 'Europe/Moscow')::date - ($1::int-1)) AT TIME ZONE 'Europe/Moscow'
        ORDER BY p.created_at DESC`,[days])
      const active = await pool.query<{ count: string }>('SELECT count(*) FROM cabinet_accounts WHERE cabinet_pro_active(is_pro,pro_expires_at)')
      const cohort = await pool.query<{ registrations: number; buyers: number }>(`SELECT count(*)::int AS registrations,
        count(*) FILTER (WHERE EXISTS (SELECT FROM pro_payments p WHERE p.account_id=a.id
          AND p.paid_at<a.created_at+interval '30 days'))::int AS buyers
        FROM cabinet_accounts a WHERE created_at>=((now() AT TIME ZONE 'Europe/Moscow')::date - ($1::int-1)) AT TIME ZONE 'Europe/Moscow'`,[days])
      return { enabled, rows, active:active.rows[0].count, registrations: cohort.rows[0].registrations, buyers: cohort.rows[0].buyers } satisfies BillingReport
    })
  }
}

export function registerWebhook(api: FastifyInstance, pool: Pool, payments: {
  sync: (account: string, id: string) => Promise<unknown>
}) {
  api.post('/billing/webhook', async request => {
    const { event, object } = parse(z.object({ event:z.string(), object:z.object({
      id:z.string(), payment_id:z.string().optional()
    }) }), request.body, 'InvalidNotification')
    const provider = event === 'refund.succeeded' ? object.payment_id : object.id
    const { rows:[p] } = await pool.query('SELECT account_id,id FROM pro_payments WHERE provider_id=$1',[provider])
    if (p) await payments.sync(p.account_id,p.id)
    return { ok:true }
  })
}
