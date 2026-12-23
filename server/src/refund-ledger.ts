import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { CabinetError } from './contracts'

const refund = z.object({
  id:z.string().min(1),payment_id:z.string(),status:z.enum(['pending','succeeded','canceled']),
  amount:z.object({currency:z.literal('RUB'),value:z.string().regex(/^\d+\.\d{2}$/)}),
  created_at:z.iso.datetime(),description:z.string().optional()
})

// The payment row is locked by the caller. Never match two refunds by amount alone.
export async function recordRefund(db:PoolClient, order:string, payment:string, data:unknown, local?:string) {
  const item=refund.parse(data)
  if (item.payment_id!==payment) throw new CabinetError(502,'RefundMismatch')
  const cents=Math.round(Number(item.amount.value)*100)
  if(!Number.isSafeInteger(cents)||cents<=0||cents>49000) throw new CabinetError(502,'RefundMismatch')
  const reference=item.description?.match(/^Skrinpak ([a-f0-9-]{36})$/)?.[1]
  const id=local ?? (z.uuid().safeParse(reference).success ? reference : undefined)
  const matched=await db.query(`UPDATE pro_refunds SET provider_id=$3,provider_at=$4,
      status=CASE WHEN status='pending' THEN $5 ELSE status END
    WHERE order_id=$1 AND cents=$2 AND (provider_id=$3 OR
      (id=$6 AND provider_id IS NULL AND status='pending'))`,
    [order,cents,item.id,item.created_at,item.status,id])
  if (matched.rowCount) return
  if (local) throw new CabinetError(502,'RefundMismatch')
  await db.query(`INSERT INTO pro_refunds(id,order_id,provider_id,provider_at,created_at,status,cents)
    VALUES($1,$2,$3,$4,$4,$5,$6)`,[randomUUID(),order,item.id,item.created_at,item.status,cents])
}
