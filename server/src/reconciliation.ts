import type { Pool } from 'pg'
import { z } from 'zod'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Session } from './auth'
import { CabinetError, parse } from './contracts'
import type { Gateway } from './payment-gateway'

const identifier=z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/)
const notification=z.object({
  event:z.enum(['payment.succeeded','payment.canceled','refund.succeeded']),
  object:z.object({id:identifier,payment_id:identifier.optional()})
}).refine(v=>v.event!=='refund.succeeded'||!!v.object.payment_id)
type Sync=(account:string|null,id:string,provider?:string,checkRefunds?:boolean)=>Promise<{status:string}>
type EventRow={id:string;event:string;payment_id:string;object_id:string;state:string}
const outstanding=`status='pending' OR refund_target IS NOT NULL
  OR EXISTS(SELECT FROM pro_refunds WHERE order_id=p.id AND status='pending')
  OR refunded*100<>(SELECT coalesce(sum(cents),0) FROM pro_refunds WHERE order_id=p.id AND status='succeeded')`

export function reconciliation(pool:Pool,gateway:Gateway|undefined,sync:Sync) {
  async function log(event:string,object:string,provider:string,state:string,detail:string|null) {
    const {rows:[row]}=await pool.query<EventRow>(`INSERT INTO billing_events(event,object_id,payment_id,state,detail,retry_at)
      VALUES($1,$2,$3,$4,$5,CASE WHEN $4='pending' THEN now() END)
      ON CONFLICT(event,object_id,payment_id) DO UPDATE SET updated_at=now(),
        deliveries=billing_events.deliveries+1,
        state=CASE WHEN excluded.state='pending' THEN billing_events.state ELSE excluded.state END,
        detail=CASE WHEN excluded.state='pending' THEN billing_events.detail ELSE excluded.detail END
      RETURNING *`,[event,object,provider,state,detail])
    return row
  }

  // Claim a delivery before calling the provider. A crash makes the claim retryable.
  async function processEvent(row:EventRow,delivery=false) {
    if(row.state==='done') return
    const claim=await pool.query(`UPDATE billing_events SET attempts=attempts+1,state='pending',retry_at=now()+interval '2 minutes'
      WHERE id=$1 AND state<>'done' AND (retry_at IS NULL OR retry_at<=now() OR ($2 AND state='review'))`,[row.id,delivery])
    if(!claim.rowCount) return
    let state='review', detail:string|null='unknown'
    try {
      const {rows:[p]}=await pool.query('SELECT id,account_id FROM pro_payments WHERE provider_id=$1',[row.payment_id])
      if(p) {
        const refund=row.event==='refund.succeeded'
        const result=await sync(p.account_id,p.id,row.payment_id,refund)
        const valid=refund ? (await pool.query(`SELECT FROM pro_refunds WHERE order_id=$1
          AND provider_id=$2 AND status='succeeded'`,[p.id,row.object_id])).rowCount : row.event==='payment.'+result.status
        state=valid?'done':'review'
        detail=valid?null:'unconfirmed'
      }
    } catch { state='error'; detail='unavailable' }
    await pool.query(`UPDATE billing_events SET state=$2,detail=$3,updated_at=now(),
      retry_at=CASE WHEN $2='error' THEN now()+interval '1 minute'*least(60,attempts)
        WHEN $2='review' AND attempts<3 THEN now()+interval '2 minutes' END WHERE id=$1 AND state<>'done'`,[row.id,state,detail])
    if(state==='error') throw new CabinetError(503,'PaymentUnavailable')
  }

  async function webhook(body:unknown) {
    const {event,object}=parse(notification,body,'InvalidNotification')
    const provider=event==='refund.succeeded'?object.payment_id!:object.id
    // Unknown orders are discovered by authenticated scans, never from untrusted input.
    if(!gateway)return {ok:true}
    const known=await pool.query('SELECT id FROM pro_payments WHERE provider_id=$1',[provider])
    if(!known.rowCount)return {ok:true}
    if(event==='refund.succeeded'){
      const existing=await pool.query('SELECT FROM pro_refunds WHERE order_id=$1 AND provider_id=$2',[known.rows[0].id,object.id])
      if(!existing.rowCount){
        const items=await gateway.refunds?.(provider)
        if(!items?.some(item=>z.object({id:z.literal(object.id),payment_id:z.literal(provider)}).safeParse(item).success))
          throw new CabinetError(503,'RefundNotConfirmed')
      }
    }
    await processEvent(await log(event,object.id,provider,'pending',null),true)
    return {ok:true}
  }

  async function retry() {
    const {rows}=await pool.query<EventRow>('SELECT * FROM billing_events WHERE retry_at<=now() ORDER BY retry_at LIMIT 20')
    for(const row of rows) await processEvent(row).catch(()=>console.warn('Notification retry failed',row.id))
    if(gateway?.list) {
      const due=await pool.query("SELECT FROM billing_scan WHERE failed AND finished_at<now()-interval '10 minutes'")
      if(due.rowCount) await scan()
    }
  }

  async function check(id:string,provider?:string,refunds=false) {
    const {rows:[p]}=await pool.query('SELECT account_id,provider_id,status FROM pro_payments WHERE id=$1',[id])
    if(!p) throw new CabinetError(404,'NotFound')
    const remote=provider??p.provider_id
    if(!remote) throw new CabinetError(409,'ManualReviewRequired')
    const result=await sync(p.account_id,id,remote,refunds)
    await pool.query(`UPDATE billing_events SET state='done',detail=NULL,retry_at=NULL,updated_at=now()
      WHERE (payment_id=$1 OR (event='scan' AND object_id=$3::text AND detail='missing')) AND state<>'done' AND (event='scan' OR event=$2 OR (event='refund.succeeded' AND EXISTS
        (SELECT FROM pro_refunds WHERE order_id=$3::uuid AND provider_id=object_id AND status='succeeded')))`,
      [remote,'payment.'+result.status,id])
    const {rows:[issue]}=await pool.query(`SELECT
      refunded*100<>(SELECT coalesce(sum(cents),0) FROM pro_refunds WHERE order_id=p.id AND status='succeeded') AS mismatch,
      refund_target IS NOT NULL AND refund_started_at<now()-interval '23 hours' AS stalled
      FROM pro_payments p WHERE id=$1`,[id])
    if(issue.mismatch||issue.stalled) {
      await log('scan',remote,remote,'review',issue.stalled?'stalled':'mismatch')
      return false
    }
    await log('scan',remote,remote,'done',null)
    return true
  }

  async function scan() {
    if(!gateway?.list) throw new CabinetError(503,'BillingDisabled')
    const lock=await pool.connect()
    let acquired=false
    try {
      acquired=(await lock.query('SELECT pg_try_advisory_lock(564471513) AS ok')).rows[0].ok
      if(!acquired) throw new CabinetError(409,'ScanRunning')
      await lock.query('UPDATE billing_scan SET started_at=now(),finished_at=NULL,failed=false')
      let payments=0,refunds=0,failed=false
      const seen=new Set<string>()
      const checked=new Set<string>()
      for(const resource of ['payments','refunds'] as const) {
        for await(const raw of gateway.list(resource)) {
          const item=z.object({id:identifier,payment_id:identifier.optional(),status:z.string(),
            metadata:z.object({order:z.string().optional()}).optional(),test:z.boolean().optional(),
            refunded_amount:z.object({value:z.string()}).optional()}).parse(raw)
          const refund=resource==='refunds'
          const provider=refund?identifier.parse(item.payment_id):item.id
          if(refund) refunds++
          else {
            payments++
            if(item.test!==((gateway.mode??'test')==='test')) throw new CabinetError(502,'PaymentEnvironmentMismatch')
            seen.add(provider)
          }
          const hint=!refund && z.uuid().safeParse(item.metadata?.order).success ? item.metadata?.order : null
          const {rows:[p]}=await lock.query(`SELECT id,provider_id,status,refunded,(${outstanding}) AS pending,
            (SELECT status FROM pro_refunds WHERE order_id=p.id AND provider_id=$3) AS refund_status
            FROM pro_payments p WHERE provider_id=$1 OR (provider_id IS NULL AND id=$2 AND status='pending')
            ORDER BY provider_id NULLS LAST LIMIT 1`,[provider,hint,item.id])
          if(!p) {
            if(checked.has(provider)) continue
            checked.add(provider)
            await log('scan',provider,provider,'review','unknown')
            continue
          }
          if(checked.has(provider)) continue
          const changed=refund ? p.refund_status!==item.status :
            !p.provider_id || p.pending || p.status!==item.status || Number(p.refunded)!==Number(item.refunded_amount?.value??0)
          if(!changed) {
            if(!refund) await lock.query(`UPDATE billing_events SET state='done',detail=NULL,updated_at=now()
              WHERE event='scan' AND payment_id=$1 AND state<>'done'`,[provider])
            continue
          }
          checked.add(provider)
          try {
            await check(p.id,provider,true)
          } catch {
            failed=true
            await log('scan',provider,provider,'error','unavailable')
          }
        }
      }
      const {rows}=await lock.query(`SELECT id,provider_id FROM pro_payments
        WHERE created_at<(SELECT started_at FROM billing_scan) AND (provider_id IS NOT NULL OR status='pending')`)
      for(const p of rows) {
        if(p.provider_id && !seen.has(p.provider_id)) {
          try { await check(p.id,p.provider_id,true) }
          catch { failed=true; await log('scan',p.provider_id,p.provider_id,'error','unavailable') }
        } else if(!p.provider_id) await log('scan',p.id,p.id,'review','missing')
      }
      await lock.query(`UPDATE billing_scan SET finished_at=now(),failed=$1,payments=$2,refunds=$3,
        successful_at=CASE WHEN $1 THEN successful_at ELSE now() END`,[failed,payments,refunds])
      return {ok:!failed,payments,refunds}
    } catch(error) {
      if(acquired) await lock.query('UPDATE billing_scan SET failed=true,finished_at=now()')
      throw error instanceof CabinetError?error:new CabinetError(502,'PaymentUnavailable')
    } finally {
      if(acquired) await lock.query('SELECT pg_advisory_unlock(564471513)').then(()=>lock.release(),()=>lock.release(true))
      else lock.release()
    }
  }

  function register(api:FastifyInstance,access:(r:FastifyRequest)=>Session) {
    api.post('/admin/billing/sync',async r=>{
      if(!access(r).isAdmin) throw new CabinetError(404,'NotFound')
      const {id,mode}=parse(z.strictObject({id:z.uuid().optional(),mode:z.enum(['test','live'])}),r.body,'InvalidPayment')
      if(mode!==(gateway?.mode??'test')) throw new CabinetError(409,'PaymentEnvironmentMismatch')
      if(!id) return scan()
      const {rows:[order]}=await pool.query('SELECT provider_id FROM pro_payments WHERE id=$1',[id])
      if(!order) throw new CabinetError(404,'NotFound')
      if(!order.provider_id) throw new CabinetError(409,'ManualReviewRequired')
      try {
        return {ok:await check(id,order.provider_id,true)}
      } catch(error) {
        await log('scan',order.provider_id,order.provider_id,'error','unavailable')
        throw error
      }
    })
    api.get('/admin/billing/sync',async r=>{
      if(!access(r).isAdmin) throw new CabinetError(404,'NotFound')
      const {page,event,state,q}=parse(z.object({
        event:z.enum(['','webhook','scan','payment.succeeded','payment.canceled','refund.succeeded']).default(''),
        state:z.enum(['','done','pending','error','review','unknown']).default(''),
        q:z.string().trim().max(100).default(''),
        page:z.coerce.number().int().min(1).max(100000).default(1)}),r.query,'InvalidFilter')
      const {rows:[summary]}=await pool.query(`SELECT s.*,
        (SELECT count(*)::int FROM pro_payments p WHERE ${outstanding}) AS pending,
        (SELECT count(*)::int FROM billing_events WHERE state='review') AS review,
        (SELECT count(*)::int FROM billing_events WHERE state='error') AS errors,
        (SELECT count(*)::int FROM billing_events) AS total FROM billing_scan s`)
      const {rows:[result]}=await pool.query(`WITH matches AS (
        SELECT * FROM billing_events
        WHERE ($1='' OR event=$1 OR ($1='webhook' AND event<>'scan'))
          AND ($2='' OR state=$2 OR ($2='unknown' AND detail='unknown'))
          AND ($3='' OR strpos(lower(payment_id),lower($3))>0 OR strpos(lower(object_id),lower($3))>0)
      ) SELECT count(*)::int AS found, coalesce((SELECT json_agg(t) FROM
        (SELECT * FROM matches ORDER BY updated_at DESC,id DESC LIMIT 10 OFFSET $4) t),'[]') AS rows
        FROM matches`,[event,state,q,(page-1)*10])
      return {...summary,...result,enabled:!!gateway?.list,mode:gateway?.mode??'test'}
    })
  }
  return {register,scan,retry,webhook}
}
