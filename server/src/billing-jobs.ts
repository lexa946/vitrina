import type { Pool } from 'pg'
import { transaction } from './db'

export function billingJobs(pool: Pool, enabled: boolean,
  start: (account: string, consent: boolean, recurring: boolean) => Promise<unknown>,
  sync: (account: string, id: string) => Promise<unknown>,
  remind?: (email: string, end: Date, auto: boolean) => Promise<void>
) {
  return async function tick() {
    if (!enabled) return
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
}
