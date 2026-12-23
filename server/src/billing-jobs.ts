import type { Pool } from 'pg'
import { transaction } from './db'

export function billingJobs(pool: Pool, enabled: boolean,
  sync: (account: string, id: string) => Promise<unknown>,
  remind?: (email: string, end: Date) => Promise<void>
) {
  return async function tick() {
    if (!enabled) return
    const { rows } = await pool.query(`SELECT account_id,id FROM pro_payments p
      WHERE (status='pending' AND created_at<now()-interval '30 seconds') OR refund_target IS NOT NULL
      OR (refunded*100<>(SELECT coalesce(sum(cents),0) FROM pro_refunds WHERE order_id=p.id AND status='succeeded'))
      OR EXISTS(SELECT FROM pro_refunds WHERE order_id=p.id AND status='pending')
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
              RETURNING email,pro_expires_at`,[row.id])
            if (a) await remind(a.email,a.pro_expires_at)
          })
        } catch { console.warn('Subscription reminder failed') }
      }
    }
  }
}
