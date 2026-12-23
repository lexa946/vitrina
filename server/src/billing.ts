import { deliverNotices,enqueue,type SendNotice } from './subscription-mail'
import type { Session } from './auth'
import { reconciliation } from './reconciliation'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { z } from 'zod'
import { CabinetError } from './contracts'
import { transaction } from './db'
import { payment, amount, type Gateway } from './payment-gateway'
import { grantSubscription, newlyRefunded, earlyEnd, eligibleForEnd } from './subscription'
import { billingJobs } from './billing-jobs'
import { billingRoutes } from './billing-routes'
import { recordRefund } from './refund-ledger'
export { type Gateway, testGateway } from './payment-gateway'

export function billing(pool: Pool, origin: string, gateway?: Gateway, notify?:SendNotice) {
  const mode=gateway?.mode??'test'
  const permitted=(email:string)=>!gateway?.testEmails || gateway.testEmails.has(email.trim().toLowerCase())
  const canCheckout=(session:Session)=>!!gateway && !gateway.paused && !session.isAdmin &&
    ((mode!=='live' && !gateway.testEmails) || session.emailVerified) && permitted(session.email)
  async function start(account: string) {
    if (!gateway || gateway.paused) throw new CabinetError(503, 'BillingDisabled')
    const id = await transaction(pool, async db => {
      const { rows: [a] } = await db.query(`SELECT *, cabinet_pro_active(is_pro,pro_expires_at) AS active
        FROM cabinet_accounts WHERE id=$1 FOR UPDATE`, [account])
      if (!a || a.active) {
        throw new CabinetError(409, 'SubscriptionChanged')
      }
      if(!permitted(a.email))throw new CabinetError(403,'CheckoutRestricted')
      const { rows: [pending] } = await db.query("SELECT * FROM pro_payments WHERE account_id=$1 AND status='pending'", [account])
      if (pending) return pending.id
      const id = randomUUID()
      await db.query('INSERT INTO pro_payments(id,account_id) VALUES($1,$2)', [id,account])
      return id
    })
    return sync(account, id)
  }

  // Persist the order before contacting the provider. Serialize finalization and cancellation per account.
  async function sync(account: string|null, id: string, provider?:string, checkRefunds=false) {
    if (!gateway) throw new CabinetError(503, 'BillingDisabled')
    return transaction(pool, async db => {
      const { rows: [a] } = await db.query('SELECT * FROM cabinet_accounts WHERE id=$1 FOR UPDATE', [account])
      const { rows: [p] } = await db.query('SELECT * FROM pro_payments WHERE id=$1 AND account_id IS NOT DISTINCT FROM $2 FOR UPDATE', [id,account])
      if ((!a && account !== null) || !p) throw new CabinetError(409,'SubscriptionChanged')
      if (p.status==='canceled' && !provider) return {status:'canceled'}
      if (provider && p.provider_id && provider!==p.provider_id) throw new CabinetError(502,'PaymentMismatch')
      const remote=p.provider_id??provider
      if (!remote && (gateway.paused || !a || !permitted(a.email))) throw new CabinetError(503,'BillingDisabled')
      if (!remote && Date.now() - p.created_at.getTime() >= 23 * 3600000) {
        throw new CabinetError(409, 'ManualReviewRequired')
      }
      const raw = remote ? await gateway(remote) : await gateway(id, {
        amount, capture: true, description: 'СкринПак PRO на 12 месяцев', metadata: { order: id },
        confirmation: { type: 'redirect', return_url: origin + '/account?payment=return' }
      })
      if (!p.provider_id && z.object({rejected:z.literal(true)}).safeParse(raw).success) {
        await db.query("UPDATE pro_payments SET status='canceled',checked_at=now() WHERE id=$1",[id])
        return { status:'canceled' }
      }
      const data = payment.parse(raw)
      if (data.test!==(mode==='test')) throw new CabinetError(502,'PaymentEnvironmentMismatch')
      if (data.metadata.order !== id || (remote && remote !== data.id) ||
        (data.status === 'succeeded' && !data.paid) || (p.status !== 'pending' && data.status !== p.status))
        throw new CabinetError(502, 'PaymentMismatch')
      const refund = Number(data.refunded_amount?.value ?? 0)
      if (!Number.isFinite(refund) || refund<Number(p.refunded) || refund>490)
        throw new CabinetError(502,'RefundMismatch')
      if (gateway.refunds && (checkRefunds || refund>0 || p.refund_target || Number(p.refunded)>0)) {
        for (const item of await gateway.refunds(data.id)) await recordRefund(db,id,data.id,item)
      }
      const {rows:[latest]}=await db.query(`SELECT status FROM pro_refunds
        WHERE order_id=$1 AND actor IS NOT NULL ORDER BY created_at DESC LIMIT 1`,[id])
      const canceled=p.refund_target && latest?.status==='canceled'
      const settled=!latest || latest.status==='succeeded'
      await db.query(`UPDATE pro_payments SET provider_id=$2,status=$3,refunded=greatest(refunded,$4),
        captured_at=coalesce($5,captured_at),
        refund_target=CASE WHEN $6 OR ($7 AND refund_target <= $4::numeric*100) THEN NULL ELSE refund_target END,
        end_on_refund=CASE WHEN $6 THEN false ELSE end_on_refund END,
        checked_at=now() WHERE id=$1`, [id,data.id,data.status,refund,data.captured_at,!!canceled,settled])
      if (p.status === 'pending' && data.status === 'succeeded') {
        // A missed payment may already have been fully refunded before our first check.
        const grant=a && refund<490 && permitted(a.email)
        const end = grant ? grantSubscription(Date.now(), a) : null
        await db.query('UPDATE pro_payments SET paid_at=now(),granted_until=$2 WHERE id=$1', [id,end])
        if(grant) await db.query('UPDATE cabinet_accounts SET is_pro=true,pro_expires_at=$2 WHERE id=$1',
          [account,end])
      }
      const ending = settled && p.end_on_refund && p.refund_target != null && Math.round(refund*100)>=p.refund_target
      if (ending) await db.query('UPDATE pro_payments SET ended_early_at=now(),end_on_refund=false WHERE id=$1',[id])
      if (ending || newlyRefunded(Number(p.refunded), refund)) {
        await db.query(`UPDATE cabinet_accounts SET is_pro=false,pro_expires_at=NULL
          WHERE id=$1 AND pro_expires_at=(SELECT granted_until FROM pro_payments WHERE id=$2)`, [account,id])
      }
      if(notify && a && data.status==='succeeded' && permitted(a.email)){
        const total=Math.round(refund*100)
        const delta=total-Math.round(Number(p.refunded)*100)
        if(ending){
          const {rows:[operation]}=await db.query(`SELECT cents FROM pro_refunds WHERE order_id=$1
            AND terminate AND status='succeeded' ORDER BY created_at DESC LIMIT 1`,[id])
          await enqueue(db,id,'ended',operation?.cents??delta,total)
        } else if(delta>0 && !p.end_on_refund){
          await enqueue(db,id,total===49000?'full':'partial',delta,total)
        } else if(p.status==='pending' && total===0){
          await enqueue(db,id,'activated',49000,0)
        }
      }
      return { status: data.status, url: data.confirmation?.confirmation_url }
    })
  }

  const tick = billingJobs(pool, !!gateway, (account,id)=>sync(account,id,undefined,true),
    notify?()=>deliverNotices(pool,notify,permitted):undefined)
  async function refund(id:string, previous:number, cents:number, terminate:boolean, reason:string, actor:string) {
    if (!gateway) throw new CabinetError(503,'BillingDisabled')
    const {rows:[p]} = await pool.query("SELECT account_id,provider_id FROM pro_payments WHERE id=$1 AND status='succeeded'",[id])
    if (!p?.provider_id) throw new CabinetError(404,'NotFound')
    await sync(p.account_id,id,p.provider_id,true)
    const target = previous + cents
    const operation = await transaction(pool, async db => {
      if (p.account_id) await db.query('SELECT id FROM cabinet_accounts WHERE id=$1 FOR UPDATE',[p.account_id])
      const {rows:[current]}=await db.query(`SELECT p.*, ${eligibleForEnd} AS eligible
        FROM pro_payments p LEFT JOIN cabinet_accounts a ON p.account_id=a.id
        WHERE p.id=$1 FOR UPDATE OF p`,[id])
      if (current.status!=='succeeded'||current.provider_id!==p.provider_id ||
          current.account_id!==p.account_id)throw new CabinetError(409,'RefundConflict')
      const {rows:[ledger]}=await db.query(`SELECT
        coalesce(sum(cents) FILTER(WHERE status='succeeded'),0)::int AS total,
        count(*) FILTER(WHERE status='pending' AND actor IS NULL)::int AS external_pending
        FROM pro_refunds WHERE order_id=$1`,[id])
      if(ledger.external_pending || ledger.total!==previous)throw new CabinetError(409,'RefundConflict')
      if (target>49000 || Math.round(Number(current.refunded)*100)!==previous)
        throw new CabinetError(409,'RefundConflict')
      if (current.refund_target!=null) {
        const {rows:[pending]}=await db.query(`SELECT id FROM pro_refunds WHERE order_id=$1 AND actor IS NOT NULL AND provider_id IS NULL
          AND status='pending' AND cents=$2 AND terminate=$3 AND created_at>now()-interval '23 hours'`,[id,cents,terminate])
        if (!pending || current.refund_target!==target) throw new CabinetError(409,'RefundConflict')
        return pending.id as string
      }
      if (terminate && earlyEnd(current)?.cents!==cents) throw new CabinetError(409,'SubscriptionChanged')
      const operation=randomUUID()
      await db.query(`INSERT INTO pro_refunds(id,order_id,cents,status,actor,reason,terminate)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[operation,id,cents,cents?'pending':'succeeded',actor,reason,terminate])
      if (!cents) {
        await db.query('UPDATE pro_payments SET ended_early_at=now() WHERE id=$1',[id])
        await db.query('UPDATE cabinet_accounts SET is_pro=false,pro_expires_at=NULL WHERE id=$1',[p.account_id])
        if(notify)await enqueue(db,id,'ended',0,previous)
      } else {
        await db.query(`UPDATE pro_payments SET refund_target=$2,refund_started_at=now(),
          end_on_refund=$3 WHERE id=$1`,[id,target,terminate])
      }
      return operation
    })
    if (!cents) return {ok:true}
    const result = await gateway(operation, {
      payment_id:p.provider_id, amount:{currency:'RUB',value:(cents/100).toFixed(2)},
      description:'Skrinpak '+operation
    },'refunds')
    const rejected=z.object({rejected:z.literal(true)}).safeParse(result).success
    await transaction(pool,async db=>{
      await db.query('SELECT id FROM pro_payments WHERE id=$1 FOR UPDATE',[id])
      if (!rejected) return recordRefund(db,id,p.provider_id,result,operation)
      const changed=await db.query("UPDATE pro_refunds SET status='rejected' WHERE id=$1 AND status='pending' AND provider_id IS NULL",[operation])
      if (changed.rowCount) await db.query('UPDATE pro_payments SET refund_target=NULL,end_on_refund=false WHERE id=$1',[id])
    })
    if (rejected) throw new CabinetError(409,'RefundRejected')
    await sync(p.account_id,id)
    const {rows:[updated]} = await pool.query(`SELECT refunded,status AS payment_status,
      (SELECT status FROM pro_refunds WHERE id=$2) AS result FROM pro_payments WHERE id=$1`,[id,operation])
    if (updated.result==='canceled') throw new CabinetError(409,'RefundCanceled')
    return {ok:updated.result==='succeeded' && Math.round(Number(updated.refunded)*100)>=target}
  }
  const recovery=reconciliation(pool,gateway,sync)
  const routes = billingRoutes(pool, {mode,enabled:!!gateway,checkoutEnabled:!!gateway&&!gateway.paused}, start, refund, canCheckout)
  function register(...args:Parameters<typeof routes>) {
    routes(...args)
    recovery.register(...args)
  }
  return { start, sync, tick, register, scan:recovery.scan,webhook:recovery.webhook,retry:recovery.retry }
}
