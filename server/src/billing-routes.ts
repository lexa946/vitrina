import type { Pool } from 'pg'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { CabinetError, parse } from './contracts'
import type { Session } from './auth'
import { earlyEnd, eligibleForEnd } from './subscription'
import type { BillingReport, BillingHistory } from '../../src/cabinet/billing-contracts'

export function billingRoutes(pool: Pool, settings:{mode:'test'|'live';enabled:boolean;checkoutEnabled:boolean}, start: (account: string) => Promise<unknown>,
  refund: (id:string,previous:number,cents:number,terminate:boolean,reason:string,actor:string)=>Promise<unknown>, canCheckout:(session:Session)=>boolean) {
  return function register(api: FastifyInstance, access: (r: FastifyRequest) => Session) {
    api.post('/billing', async r => {
      const s = access(r)
      if (s.isAdmin) throw new CabinetError(409,'AdminAccount')
      const {mode}=parse(z.strictObject({mode:z.enum(['test','live']).default('test')}), r.body, 'InvalidCheckout')
      if(mode!==settings.mode) throw new CabinetError(409,'PaymentEnvironmentMismatch')
      if(!canCheckout(s)) throw new CabinetError(403,'CheckoutRestricted')
      return start(s.accountId)
    })
    api.get('/billing', async r => {
      const s = access(r)
      if(settings.mode==='live' && !s.emailVerified) throw new CabinetError(403,'VerifiedEmailRequired')
      const { rows } = await pool.query<BillingHistory['rows'][number]>(`SELECT p.id,p.created_at,p.status,p.refunded,
          CASE WHEN $2 AND q.state IN ('queued','sent','error') THEN q.url END AS receipt
          FROM pro_payments p LEFT JOIN receipt_queue q ON q.id=p.id
        WHERE p.account_id=$1 ORDER BY p.created_at DESC LIMIT 50`,[s.accountId,settings.mode==='live'])
      return { ...settings, checkoutEnabled:canCheckout(s), rows:rows.map(({receipt,...p})=>receipt?{...p,receipt}:p) } satisfies BillingHistory
    })
    api.post('/admin/billing/refund', async r => {
      const session=access(r)
      if (!session.isAdmin) throw new CabinetError(404,'NotFound')
      const {id,previous,cents,terminate,reason,mode} = parse(z.strictObject({
        mode:z.enum(['test','live']).default('test'),
        id:z.uuid(), previous:z.int().min(0).max(48999), cents:z.int().min(0).max(49000),
        terminate:z.boolean().default(false),reason:z.string().trim().min(1).max(500)
      }).refine(v=>v.terminate || v.cents>0),r.body,'InvalidRefund')
      if(mode!==settings.mode) throw new CabinetError(409,'PaymentEnvironmentMismatch')
      return refund(id,previous,cents,terminate,reason,session.email)
    })
    api.get('/admin/billing/ledger', async r=>{
      if (!access(r).isAdmin) throw new CabinetError(404,'NotFound')
      const {q,kind,status,page,from,to}=parse(z.object({
        q:z.string().trim().max(200).default(''),page:z.coerce.number().int().min(1).max(100000).default(1),
        kind:z.enum(['payment','refund','termination','']).default(''),
        status:z.enum(['pending','succeeded','canceled','rejected','']).default(''),
        from:z.iso.date().optional(),to:z.iso.date().optional()
      }).refine(v=>!v.from||!v.to||v.from<=v.to),r.query,'InvalidFilter')
      const {rows:[result]}=await pool.query(`WITH filtered AS (
        SELECT * FROM pro_ledger WHERE ($1='' OR kind=$1) AND ($2='' OR status=$2)
        AND ($3='' OR strpos(lower(concat_ws(' ',email,actor,id,order_id,payment_id,refund_id,reason)),lower($3))>0)
        AND ($4::date IS NULL OR occurred >= $4::date::timestamp AT TIME ZONE 'Europe/Moscow')
        AND ($5::date IS NULL OR occurred < ($5::date+1)::timestamp AT TIME ZONE 'Europe/Moscow')
      ) SELECT count(*)::int AS total,
        coalesce(sum(cents) FILTER(WHERE kind='payment' AND status='succeeded'),0)::float8 AS income,
        coalesce(sum(cents) FILTER(WHERE kind<>'payment' AND status='succeeded'),0)::float8 AS returned,
        coalesce((SELECT json_agg(t) FROM (SELECT f.*,p.refunded::text,p.paid_at,p.granted_until,
          ${eligibleForEnd} AS eligible FROM filtered f JOIN pro_payments p ON f.order_id=p.id
          LEFT JOIN cabinet_accounts a ON p.account_id=a.id
          ORDER BY f.occurred DESC,f.id DESC LIMIT 20 OFFSET $6) t),'[]') AS rows
        FROM filtered`,[kind,status,q,from,to,(page-1)*20])
      return {...result,...settings,rows:result.rows.map(({eligible,paid_at,granted_until,...row}:{
        eligible:boolean;paid_at:string|null;granted_until:string|null;refunded:string
      })=>({...row,quote:earlyEnd({eligible,refunded:row.refunded,
        paid_at:paid_at?new Date(paid_at):null,granted_until:granted_until?new Date(granted_until):null})}))}
    })
    api.post('/admin/billing/receipt', async r => {
      if (!access(r).isAdmin) throw new CabinetError(404,'NotFound')
      if(settings.mode!=='test') throw new CabinetError(409,'TestReceiptOnly')
      const { id } = parse(z.object({id:z.uuid()}),r.body,'InvalidPayment')
      await pool.query("UPDATE pro_payments SET receipt_sent=true WHERE id=$1 AND status='succeeded'",[id])
      return {ok:true}
    })
    api.get('/admin/billing', async r => {
      if (!access(r).isAdmin) throw new CabinetError(404,'NotFound')
      const { days } = parse(z.object({days:z.coerce.number().int().min(0).max(366)}),r.query,'InvalidPeriod')
      const { rows:payments } = await pool.query(`SELECT coalesce(email,'Удалённый аккаунт') AS email,p.id,p.created_at,status,refunded,
        CASE WHEN $2 THEN EXISTS(SELECT FROM receipt_queue q WHERE q.id=p.id AND q.state IN ('sent','closed'))
          ELSE p.receipt_sent END AS receipt_sent,
        p.ended_early_at IS NOT NULL AS ended, p.paid_at,p.granted_until,p.provider_id,
        (p.refund_target IS NOT NULL OR EXISTS(SELECT FROM pro_refunds WHERE order_id=p.id AND status='pending')
          OR p.refunded*100<>(SELECT coalesce(sum(cents),0) FROM pro_refunds WHERE order_id=p.id AND status='succeeded')) AS refund_pending,${eligibleForEnd} AS eligible
        FROM pro_payments p LEFT JOIN cabinet_accounts a ON a.id=p.account_id
        WHERE $1::int=0 OR p.created_at >= ((now() AT TIME ZONE 'Europe/Moscow')::date - ($1::int-1)) AT TIME ZONE 'Europe/Moscow'
        ORDER BY p.created_at DESC`,[days,settings.mode==='live'])
      const rows = payments.map(({eligible,paid_at,granted_until,...row})=>({
        ...row,granted_until,quote:earlyEnd({eligible,paid_at,granted_until,refunded:row.refunded})
      }))
      const active = await pool.query<{ count: string }>('SELECT count(*) FROM cabinet_accounts WHERE cabinet_pro_active(is_pro,pro_expires_at)')
      const cohort = await pool.query<{ registrations: number; buyers: number }>(`SELECT count(*)::int AS registrations,
        count(*) FILTER (WHERE EXISTS (SELECT FROM pro_payments p WHERE p.account_id=a.id
          AND p.paid_at<a.created_at+interval '30 days'))::int AS buyers
        FROM cabinet_accounts a WHERE $1::int=0 OR created_at>=((now() AT TIME ZONE 'Europe/Moscow')::date - ($1::int-1)) AT TIME ZONE 'Europe/Moscow'`,[days])
      return { ...settings, rows, active:active.rows[0].count, registrations: cohort.rows[0].registrations, buyers: cohort.rows[0].buyers } satisfies BillingReport
    })
  }
}
