import { z } from 'zod'
import { CabinetError } from './contracts'
export const amount = { value: '490.00', currency: 'RUB' }
export const payment = z.object({
  id: z.string().min(1), test: z.literal(true), status: z.enum(['pending','succeeded','canceled']),
  paid: z.boolean(), amount: z.object({ currency: z.literal('RUB'), value: z.literal('490.00') }),
  metadata: z.object({ order: z.string() }),
  refunded_amount: z.object({ currency: z.literal('RUB'), value: z.string() }).optional(),
  payment_method: z.object({ saved: z.boolean(), id: z.string().optional() }).optional(),
  confirmation: z.object({ confirmation_url: z.url().optional() }).optional()
})
export type Gateway = (id: string, body?: object) => Promise<unknown>

export function testGateway(shop?: string, key?: string): Gateway | undefined {
  if (!shop && !key) return
  if (!shop || !/^\d+$/.test(shop) || !key?.startsWith('test_')) throw Error('Expected YooKassa test credentials')
  return async (id, body) => {
    const response = await fetch('https://api.yookassa.ru/v3/payments' + (body ? '' : '/' + encodeURIComponent(id)), {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { Authorization: 'Basic ' + Buffer.from(shop + ':' + key).toString('base64'),
        ...(body ? { 'Idempotence-Key': id, 'Content-Type': 'application/json' } : {}) },
      body: JSON.stringify(body)
    })
    if (body && response.status === 400) return { rejected:true }
    if (!response.ok) throw new CabinetError(502, 'PaymentUnavailable')
    return response.json()
  }
}
