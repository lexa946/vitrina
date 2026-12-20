import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { proEnd } from '../../src/cabinet/pro-term'
import { CabinetError, parse } from './contracts'
import { transaction } from './db'
import type { Session } from './auth'

const amount = { value: '490.00', currency: 'RUB' }
const payment = z.object({
  id: z.string().min(1), test: z.literal(true), status: z.enum(['pending','succeeded','canceled']),
  paid: z.boolean(), amount: z.object({ currency: z.literal('RUB'), value: z.literal('490.00') }),
  metadata: z.object({ order: z.string() }),
  refunded_amount: z.object({ currency: z.literal('RUB'), value: z.string() }).optional(),
  payment_method: z.object({ saved: z.boolean(), id: z.string().optional() }).optional(),
  confirmation: z.object({ confirmation_url: z.url().optional() }).optional()
})
export type Gateway = (id: string, body?: object) => Promise<unknown>

export function testGateway(shop?: string, key?: string): Gateway | undefined {
  if (!shop && !key) return
  if (!shop || !/^\d+$/.test(shop) || !key?.startsWith('test_')) throw Error('Expected YooKassa test credentials')
  return async (id, body) => {
    const response = await fetch('https://api.yookassa.ru/v3/payments' + (body ? '' : '/' + encodeURIComponent(id)), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Basic ' + Buffer.from(shop + ':' + key).toString('base64'),
        ...(body ? { 'Idempotence-Key': id, 'Content-Type': 'application/json' } : {}) },
      body: JSON.stringify(body)
    })
    if (body && response.status === 400) return { rejected:true }
    if (!response.ok) throw new CabinetError(502, 'PaymentUnavailable')
    return response.json()
  }
}

export function billing(pool: Pool, origin: string, gateway?: Gateway, remind?: (email:string, end:Date, auto:boolean) => Promise<void>) {
  async function start(account: string, consent: boolean, recurring = false) {
    if (!gateway) throw new CabinetError(503, 'BillingDisabled')
    const id = await transaction(pool, async db => {
      const { rows: [a] } = await db.query(`SELECT *, cabinet_pro_active(is_pro,pro_expires_at) AS active
        FROM cabinet_accounts WHERE id=$1 FOR UPDATE`, [account])
      if (!a || a.active || (recurring && (!a.renewal_method || !a.is_pro || !a.pro_expires_at))) {
        throw new CabinetError(409, 'SubscriptionChanged')
      }
      const { rows: [pending] } = await db.query("SELECT * FROM pro_payments WHERE account_id=$1 AND status='pending'", [account])
      if (pending) {
        if (pending.recurring !== recurring || pending.consent !== consent) throw new CabinetError(409, 'PaymentPending')
        return pending.id
      }
      const id = randomUUID()
      await db.query('INSERT INTO pro_payments(id,account_id,consent,recurring) VALUES($1,$2,$3,$4)', [id,account,consent,recurring])
      return id
    })
    return sync(account, id)
  }

  // Persist the order before contacting the provider. Serialize finalization and cancellation per account.
  async function sync(account: string, id: string) {
    if (!gateway) throw new CabinetError(503, 'BillingDisabled')
    return transaction(pool, async db => {
      const { rows: [a] } = await db.query('SELECT * FROM cabinet_accounts WHERE id=$1 FOR UPDATE', [account])
      const { rows: [p] } = await db.query('SELECT * FROM pro_payments WHERE id=$1 AND account_id=$2 FOR UPDATE', [id,account])
      if (!a || !p || p.status === 'canceled') return { status: 'canceled' }
      if (!p.provider_id && (Date.now() - p.created_at.getTime() >= 23 * 3600000 || (p.recurring && !a.renewal_method))) {
        throw new CabinetError(409, 'ManualReviewRequired')
      }
      const raw = p.provider_id ? await gateway(p.provider_id) : await gateway(id, {
        amount, capture: true, description: 'СкринПак PRO на 12 месяцев', metadata: { order: id },
        ...(p.recurring ? { payment_method_id: a.renewal_method } : {
          confirmation: { type: 'redirect', return_url: origin + '/account?payment=return' },
          ...(p.consent ? { save_payment_method: true } : {})
        })
      })
      if (!p.provider_id && z.object({rejected:z.literal(true)}).safeParse(raw).success) {
        await db.query("UPDATE pro_payments SET status='canceled',checked_at=now() WHERE id=$1",[id])
        if (p.recurring) await db.query('UPDATE cabinet_accounts SET renewal_method=NULL WHERE id=$1',[account])
        return { status:'canceled' }
      }
      const data = payment.parse(raw)
      if (data.metadata.order !== id || (p.provider_id && p.provider_id !== data.id) ||
        (data.status === 'succeeded' && !data.paid) || (p.status === 'succeeded' && data.status !== p.status))
        throw new CabinetError(502, 'PaymentMismatch')
      const refund = Number(data.refunded_amount?.value ?? 0)
      await db.query(`UPDATE pro_payments SET provider_id=$2,status=$3,refunded=greatest(refunded,$4),
        checked_at=now() WHERE id=$1`, [id,data.id,data.status,refund])
      if (p.status === 'pending' && data.status === 'succeeded') {
        const end = a.is_pro && !a.pro_expires_at ? null : proEnd(Math.max(Date.now(),
          a.is_pro ? a.pro_expires_at.getTime() : 0), { months: 12 })
        const method = p.recurring ? a.renewal_method : !p.opted_out && p.consent && data.payment_method?.saved ? data.payment_method.id : null
        await db.query('UPDATE pro_payments SET paid_at=now(),granted_until=$2 WHERE id=$1', [id,end])
        await db.query('UPDATE cabinet_accounts SET is_pro=true,pro_expires_at=$2,renewal_method=$3 WHERE id=$1',
          [account,end,end ? method : null])
      }
      if (refund === 490 && Number(p.refunded) < 490) {
        await db.query(`UPDATE cabinet_accounts SET is_pro=false,renewal_method=NULL,pro_expires_at=NULL
          WHERE id=$1 AND pro_expires_at=(SELECT granted_until FROM pro_payments WHERE id=$2)`, [account,id])
      }
      if (p.recurring && data.status === 'canceled')
        await db.query('UPDATE cabinet_accounts SET renewal_method=NULL WHERE id=$1', [account])
      return { status: data.status, url: data.confirmation?.confirmation_url }
    })
  }

  async function tick() {
    if (!gateway) return
    const { rows } = await pool.query(`SELECT account_id,id FROM pro_payments
      WHERE status='pending' AND created_at<now()-interval '30 seconds'
      ORDER BY checked_at NULLS FIRST,created_at LIMIT 20`)
    for (const p of rows) {
      try { await sync(p.account_id,p.id) } catch {
        await pool.query('UPDATE pro_payments SET checked_at=now() WHERE id=$1',[p.id])
        console.warn('Check payment',p.id)
      }
    }
    if (remind) {
      const notices = await pool.query(`SELECT id FROM cabinet_accounts WHERE is_pro AND pro_expires_at>now()
        AND pro_expires_at<=now()+interval '3 days' AND reminder_for IS DISTINCT FROM pro_expires_at
        AND EXISTS (SELECT FROM pro_payments WHERE account_id=cabinet_accounts.id AND granted_until=pro_expires_at)
        LIMIT 20`)
      for (const row of notices.rows) {
        try {
          await transaction(pool, async db => {
            const {rows:[a]} = await db.query(`UPDATE cabinet_accounts SET reminder_for=pro_expires_at
              WHERE id=$1 AND is_pro AND reminder_for IS DISTINCT FROM pro_expires_at
              AND pro_expires_at BETWEEN now() AND now()+interval '3 days'
              RETURNING email,pro_expires_at,renewal_method`,[row.id])
            if (a) await remind(a.email,a.pro_expires_at,!!a.renewal_method)
          })
        } catch { console.warn('Subscription reminder failed') }
      }
    }
    const due = await pool.query(`SELECT id FROM cabinet_accounts a WHERE renewal_method IS NOT NULL AND is_pro
      AND pro_expires_at<=now() AND NOT EXISTS (SELECT FROM pro_payments WHERE account_id=a.id AND status='pending')
      ORDER BY pro_expires_at LIMIT 20`)
    for (const a of due.rows) {
      try { await start(a.id,true,true) } catch { console.warn('Renewal pending review') }
    }
  }

  function register(api: FastifyInstance, access: (r: FastifyRequest) => Session) {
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
      const { rows } = await pool.query(`SELECT id,created_at,status,refunded,recurring,consent, opted_out FROM pro_payments
        WHERE account_id=$1 ORDER BY created_at DESC LIMIT 50`,[s.accountId])
      const account = await pool.query('SELECT renewal_method IS NOT NULL AS enabled FROM cabinet_accounts WHERE id=$1',[s.accountId])
      return { enabled: !!gateway, auto: account.rows[0]?.enabled, rows }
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
      const { rows } = await pool.query(`SELECT email,p.id,p.created_at,status,refunded,recurring,receipt_sent
        FROM pro_payments p JOIN cabinet_accounts a ON a.id=p.account_id
        WHERE p.created_at >= ((now() AT TIME ZONE 'Europe/Moscow')::date - ($1::int-1)) AT TIME ZONE 'Europe/Moscow'
        ORDER BY p.created_at DESC`,[days])
      const active = await pool.query('SELECT count(*) FROM cabinet_accounts WHERE cabinet_pro_active(is_pro,pro_expires_at)')
      const cohort = await pool.query(`SELECT count(*)::int AS registrations,
        count(*) FILTER (WHERE EXISTS (SELECT FROM pro_payments p WHERE p.account_id=a.id
          AND p.paid_at<a.created_at+interval '30 days'))::int AS buyers
        FROM cabinet_accounts a WHERE created_at>=((now() AT TIME ZONE 'Europe/Moscow')::date - ($1::int-1)) AT TIME ZONE 'Europe/Moscow'`,[days])
      return { enabled:!!gateway, rows, active:active.rows[0].count, ...cohort.rows[0] }
    })
  }
  return { start,sync,tick,register }
}
