import type { Pool } from 'pg'

export function billingJobs(pool: Pool, enabled: boolean,
  sync: (account: string, id: string) => Promise<unknown>,
  notify?: () => Promise<void>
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
    await notify?.()
  }
}
