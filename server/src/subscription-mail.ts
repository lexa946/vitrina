import type { Pool,PoolClient } from 'pg'
import { transaction } from './db'

export type Notice={
  kind:'activated'|'partial'|'full'|'ended'|'expiring'|'expired'
  cents:number
  occurred:Date
  deadline:Date|null
  active:boolean
}
export type SendNotice=(email:string,notice:Notice,id:string)=>Promise<void>

// Called under the order lock, in the same transaction as the subscription change.
export async function enqueue(db:PoolClient,id:string,kind:Notice['kind'],cents:number,total:number){
  await db.query(`INSERT INTO subscription_mail(order_id,kind,event_key,cents,occurred,deadline)
    SELECT id,$2,$3,$4,CASE WHEN $2='activated' THEN coalesce(captured_at,paid_at)
      WHEN $2='ended' THEN ended_early_at ELSE coalesce((SELECT max(provider_at) FROM pro_refunds
        WHERE order_id=p.id AND status='succeeded'),now()) END,granted_until
    FROM pro_payments p WHERE id=$1 AND account_id IS NOT NULL
    ON CONFLICT DO NOTHING`,[id,kind,String(total),cents])
}

export async function deliverNotices(pool:Pool,send:SendNotice,allowed:(email:string)=>boolean){
  // Ignore expired historical subscriptions on first install. Preserve legacy reminders.
  await pool.query(`INSERT INTO subscription_mail(order_id,kind,event_key,cents,occurred,deadline)
    SELECT p.id,CASE WHEN a.pro_expires_at<=now() THEN 'expired' ELSE 'expiring' END,
      extract(epoch FROM a.pro_expires_at)::text,49000,coalesce(p.captured_at,p.paid_at,p.created_at),a.pro_expires_at
    FROM cabinet_accounts a JOIN pro_payments p ON p.account_id=a.id AND p.granted_until=a.pro_expires_at
    WHERE a.is_pro AND p.status='succeeded' AND p.ended_early_at IS NULL AND p.refunded<490
      AND a.pro_expires_at>=(SELECT applied_at FROM cabinet_migrations WHERE name='016_subscription_mail.sql')
      AND a.pro_expires_at<=now()+interval '3 days'
      AND (a.pro_expires_at<=now() OR a.reminder_for IS DISTINCT FROM a.pro_expires_at)
      AND NOT EXISTS (SELECT FROM subscription_mail existing WHERE existing.order_id=p.id
        AND existing.kind=CASE WHEN a.pro_expires_at<=now() THEN 'expired' ELSE 'expiring' END
        AND existing.event_key=extract(epoch FROM a.pro_expires_at)::text)
    ON CONFLICT DO NOTHING`)
  for(let i=0;i<20;i++){
    const processed=await transaction(pool,async db=>{
      const {rows:[r]}=await db.query(`SELECT n.*,a.email,a.pro_expires_at,
        coalesce(cabinet_pro_active(a.is_pro,a.pro_expires_at),false) AS active,
        a.is_pro AND a.pro_expires_at=n.deadline AS same_term,
        n.deadline>now() AS future,p.ended_early_at,p.refunded
        FROM subscription_mail n JOIN pro_payments p ON p.id=n.order_id
        LEFT JOIN cabinet_accounts a ON a.id=p.account_id
        WHERE n.state='queued' AND n.retry_at<=now()
        AND NOT EXISTS(SELECT FROM subscription_mail prev WHERE prev.order_id=n.order_id
          AND prev.state='queued' AND prev.created_at<n.created_at)
        ORDER BY n.created_at LIMIT 1 FOR UPDATE OF n SKIP LOCKED`)
      if(!r)return false
      const ended=r.ended_early_at||Number(r.refunded)===490
      if(!r.email||!allowed(r.email)||
        (r.kind==='activated'&&(!r.active||ended))||
        (r.kind==='expiring'&&(!r.same_term||!r.future||ended))||
        (r.kind==='expired'&&(!r.same_term||r.future||ended))){
        await db.query("UPDATE subscription_mail SET state='skipped' WHERE id=$1",[r.id])
        return true
      }
      try {
        await send(r.email,{kind:r.kind,cents:r.cents,occurred:r.occurred,deadline:r.pro_expires_at,active:r.active},r.id)
      } catch {
        await db.query(`UPDATE subscription_mail SET attempts=attempts+1,
          state=CASE WHEN attempts>=4 THEN 'failed' ELSE 'queued' END,
          retry_at=now()+interval '1 minute'*(1<<attempts) WHERE id=$1`,[r.id])
        console.warn('Subscription email failed',r.id)
        return true
      }
      await db.query("UPDATE subscription_mail SET attempts=attempts+1,state='sent',sent_at=now() WHERE id=$1",[r.id])
      return true
    })
    if(!processed)break
  }
}
