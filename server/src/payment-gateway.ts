import { z } from 'zod'
import { CabinetError } from './contracts'
export const amount = { value: '490.00', currency: 'RUB' }
export const payment = z.object({
  id: z.string().min(1), test: z.boolean(), status: z.enum(['pending','succeeded','canceled']),
  paid: z.boolean(), amount: z.object({ currency: z.literal('RUB'), value: z.literal('490.00') }),
  metadata: z.object({ order: z.string() }),
  captured_at: z.iso.datetime().optional(),
  refunded_amount: z.object({ currency: z.literal('RUB'), value: z.string().regex(/^\d+\.\d{2}$/) }).optional(),
  confirmation: z.object({ confirmation_url: z.url({protocol:/^https$/}).optional() }).optional()
})
export type Gateway = ((id: string, body?: object, resource?: 'payments'|'refunds') => Promise<unknown>) & {
  mode?: 'test'|'live'
  paused?: boolean
  testEmails?: ReadonlySet<string>
  verify?: ()=>Promise<void>
  refunds?: (paymentId:string)=>Promise<unknown[]>
  list?: (resource:'payments'|'refunds', paymentId?:string)=>AsyncGenerator<unknown>
}

export function testGateway(shop?: string, key?: string): Gateway | undefined {
  if (!shop && !key) return
  return shopGateway('test',shop,key)
}

export function shopGateway(mode:'test'|'live',shop?:string,key?:string):Gateway {
  if (!shop || !/^\d+$/.test(shop) || !key || !key.startsWith(mode+'_') || !/^\S+$/.test(key) || key.length<=5)
    throw Error('Invalid YooKassa credentials for '+mode)
  const authorization = 'Basic ' + Buffer.from(shop + ':' + key).toString('base64')
  const gateway:Gateway = async (id, body, resource = 'payments') => {
    const response = await fetch('https://api.yookassa.ru/v3/' + resource + (body ? '' : '/' + encodeURIComponent(id)), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: authorization,
        ...(body ? { 'Idempotence-Key': id, 'Content-Type': 'application/json' } : {}) },
      body: JSON.stringify(body)
    })
    if (body && response.status === 400) return { rejected:true }
    if (!response.ok) throw new CabinetError(502, 'PaymentUnavailable')
    return response.json()
  }
  gateway.mode=mode
  gateway.verify=async()=>{
    const response=await fetch('https://api.yookassa.ru/v3/me',{
      headers:{Authorization:authorization},redirect:'error',signal:AbortSignal.timeout(8000)
    })
    if (!response.ok) throw Error('YooKassa shop verification failed')
    const info=await response.json() as {account_id?:string;test?:boolean;status?:string}
    if (info.account_id!==shop || info.test!==(mode==='test') || info.status!=='enabled')
      throw Error('YooKassa shop mismatch or disabled')
  }
  gateway.list = async function* (resource,paymentId) {
    const query=new URLSearchParams({limit:'100'})
    if(paymentId) query.set('payment_id',paymentId)
    for (;;) {
      const response=await fetch('https://api.yookassa.ru/v3/'+resource+'?'+query,{
        headers:{Authorization:authorization},redirect:'error',signal:AbortSignal.timeout(10000)
      })
      if (!response.ok) throw new CabinetError(502,'PaymentListUnavailable')
      const page=z.object({items:z.array(z.unknown()),next_cursor:z.string().optional()}).parse(await response.json())
      yield* page.items
      if (!page.next_cursor) return
      query.set('cursor',page.next_cursor)
    }
  }
  gateway.refunds=async id=>{
    const items:unknown[]=[]
    for await(const item of gateway.list!('refunds',id)) items.push(item)
    return items
  }
  return gateway
}
