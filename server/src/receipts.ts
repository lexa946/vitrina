import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { z } from 'zod'
import type { Session } from './auth'
import { CabinetError, parse } from './contracts'
import { transaction } from './db'

export type SendReceipt=(email:string,url:string,cents:number,id:string)=>Promise<void>
// Only the printed receipt of the seller named in the offer. Never fetch a submitted URL.
const link=z.string().trim().regex(/^https:\/\/lknpd\.nalog\.ru\/api\/v1\/receipt\/525634569530\/[a-zA-Z0-9_-]{6,64}\/print\/?$/)
  .transform(url=>url.replace(/\/$/,''))
const command=z.strictObject({
  id:z.uuid(),revision:z.uuid().nullable(),cents:z.int().min(0).max(49000),
  action:z.enum(['issue','retry','cancel']),url:link.optional(),mode:z.literal('live')
}).refine(v=>(v.action==='issue')===!!v.url && (v.action==='cancel')===(v.cents===0))

export function receiptService(pool:Pool,live:boolean,send?:SendReceipt){
  // Serialize delivery with refunds and corrections. SMTP acceptance is not proof of inbox delivery.
  async function deliver(id:string){
    if(!live||!send)return
    await transaction(pool,async db=>{
      await db.query('SELECT id FROM pro_payments WHERE id=$1 FOR UPDATE',[id])
      const {rows:[r]}=await db.query(`SELECT * FROM receipt_queue WHERE id=$1 AND retry_at<=now()
        AND state IN ('queued','error') AND email IS NOT NULL`,[id])
      if(!r)return
      try {
        await send(r.email,link.parse(r.url),r.cents,r.revision)
      } catch {
        await db.query(`UPDATE pro_receipts SET attempts=attempts+1,retry_at=CASE WHEN attempts<4 THEN
          now()+interval '1 minute'*(1<<attempts) END WHERE id=$1`,[r.revision])
        return
      }
      await db.query('UPDATE pro_receipts SET sent_at=now(),attempts=attempts+1,retry_at=NULL WHERE id=$1',[r.revision])
      await db.query('UPDATE pro_payments SET receipt_sent=true WHERE id=$1',[id])
    })
  }
  async function tick(){
    if(!live||!send)return
    const {rows}=await pool.query(`SELECT id FROM receipt_queue WHERE state IN ('queued','error')
      AND email IS NOT NULL AND retry_at<=now() ORDER BY retry_at LIMIT 10`)
    for(const row of rows) await deliver(row.id)
  }
  function register(api:FastifyInstance,access:(r:FastifyRequest)=>Session){
    api.get('/admin/billing/receipts',async r=>{
      if(!access(r).isAdmin)throw new CabinetError(404,'NotFound')
      const {rows}=await pool.query(`SELECT q.*,coalesce((SELECT json_agg(json_build_object(
        'url',url,'cents',cents,'created',created_at,'actor',actor,'sent',sent_at) ORDER BY created_at DESC)
        FROM pro_receipts WHERE order_id=q.id),'[]') AS history FROM receipt_queue q
        ORDER BY paid_at DESC`)
      return {live,rows}
    })
    api.post('/admin/billing/receipts',async r=>{
      const actor=access(r)
      if(!actor.isAdmin)throw new CabinetError(404,'NotFound')
      if(!live)throw new CabinetError(409,'PaymentEnvironmentMismatch')
      const v=parse(command,r.body,'InvalidReceipt')
      await transaction(pool,async db=>{
        await db.query('SELECT id FROM pro_payments WHERE id=$1 FOR UPDATE',[v.id])
        const {rows:[row]}=await db.query('SELECT * FROM receipt_queue WHERE id=$1',[v.id])
        if(!row||row.revision!==v.revision||row.cents!==v.cents||['closed','waiting'].includes(row.state))
          throw new CabinetError(409,'ReceiptChanged')
        if(v.action!=='cancel'&&(!row.email||!send))throw new CabinetError(409,'ReceiptUnavailable')
        if(v.action==='retry'){
          if(row.state!=='error')throw new CabinetError(409,'ReceiptChanged')
          await db.query('UPDATE pro_receipts SET retry_at=now(),attempts=0 WHERE id=$1',[row.revision])
          return
        }
        const inserted=await db.query(`INSERT INTO pro_receipts(id,order_id,cents,url,actor,retry_at,created_at)
          VALUES($1,$2,$3,$4,$5,CASE WHEN $3::integer>0 THEN now() END,clock_timestamp())
          ON CONFLICT(url) DO NOTHING`,[randomUUID(),v.id,v.cents,v.url,actor.email])
        if(!inserted.rowCount)throw new CabinetError(409,'DuplicateReceipt')
        await db.query('UPDATE pro_payments SET receipt_sent=false WHERE id=$1',[v.id])
      })
      if(v.cents)await deliver(v.id)
      return {ok:true}
    })
  }
  return {register,tick}
}
