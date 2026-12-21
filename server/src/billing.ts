import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { z } from 'zod'
import { CabinetError } from './contracts'
import { transaction } from './db'
import { payment, amount, type Gateway } from './payment-gateway'
import { grantSubscription, newlyRefunded } from './subscription'
import { billingJobs } from './billing-jobs'
import { billingRoutes } from './billing-routes'
export { type Gateway, testGateway } from './payment-gateway'

export function billing(pool: Pool, origin: string, gateway?: Gateway, remind?: (email:string, end:Date) => Promise<void>) {
  async function start(account: string) {
    if (!gateway) throw new CabinetError(503, 'BillingDisabled')
    const id = await transaction(pool, async db => {
      const { rows: [a] } = await db.query(`SELECT *, cabinet_pro_active(is_pro,pro_expires_at) AS active
        FROM cabinet_accounts WHERE id=$1 FOR UPDATE`, [account])
      if (!a || a.active) {
        throw new CabinetError(409, 'SubscriptionChanged')
      }
      const { rows: [pending] } = await db.query("SELECT * FROM pro_payments WHERE account_id=$1 AND status='pending'", [account])
      if (pending) return pending.id
      const id = randomUUID()
      await db.query('INSERT INTO pro_payments(id,account_id) VALUES($1,$2)', [id,account])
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
      if (!p.provider_id && Date.now() - p.created_at.getTime() >= 23 * 3600000) {
        throw new CabinetError(409, 'ManualReviewRequired')
      }
      const raw = p.provider_id ? await gateway(p.provider_id) : await gateway(id, {
        amount, capture: true, description: 'СкринПак PRO на 12 месяцев', metadata: { order: id },
        confirmation: { type: 'redirect', return_url: origin + '/account?payment=return' }
      })
      if (!p.provider_id && z.object({rejected:z.literal(true)}).safeParse(raw).success) {
        await db.query("UPDATE pro_payments SET status='canceled',checked_at=now() WHERE id=$1",[id])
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
        const end = grantSubscription(Date.now(), a)
        await db.query('UPDATE pro_payments SET paid_at=now(),granted_until=$2 WHERE id=$1', [id,end])
        await db.query('UPDATE cabinet_accounts SET is_pro=true,pro_expires_at=$2 WHERE id=$1',
          [account,end])
      }
      if (newlyRefunded(Number(p.refunded), refund)) {
        await db.query(`UPDATE cabinet_accounts SET is_pro=false,pro_expires_at=NULL
          WHERE id=$1 AND pro_expires_at=(SELECT granted_until FROM pro_payments WHERE id=$2)`, [account,id])
      }
      return { status: data.status, url: data.confirmation?.confirmation_url }
    })
  }

  const tick = billingJobs(pool, !!gateway, sync, remind)
  const register = billingRoutes(pool, !!gateway, start)
  return { start, sync, tick, register }
}
