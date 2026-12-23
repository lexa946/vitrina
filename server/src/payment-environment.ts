import type { Pool } from 'pg'
import { z } from 'zod'
import { shopGateway } from './payment-gateway'
import { transaction } from './db'

export function paymentEnvironment(env:NodeJS.ProcessEnv,origin:string) {
  const mode=z.enum(['test','live']).parse(env.YOOKASSA_MODE??'test')
  const live=mode==='live'
  const enabled=z.enum(['0','1']).parse(env.YOOKASSA_CHECKOUT_ENABLED||(live?'0':'1'))
  const shop=live?env.YOOKASSA_LIVE_SHOP_ID:env.YOOKASSA_TEST_SHOP_ID
  const key=live?env.YOOKASSA_LIVE_SECRET:env.YOOKASSA_TEST_SECRET
  if (live) {
    const url=new URL(origin)
    if (url.protocol!=='https:' || /^(localhost|127\..*|\[::1\])$/.test(url.hostname) ||
        (env.CABINET_TEST_AUTH??'0')!=='0') throw Error('Live payments require HTTPS and production login')
    if (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS || !z.email().safeParse(env.SMTP_FROM).success ||
        !z.coerce.number().int().min(1).max(65535).safeParse(env.SMTP_PORT??587).success)
      throw Error('Live payments require SMTP configuration')
  }
  const gateway=live||shop||key ? shopGateway(mode,shop,key) : undefined
  if (gateway) gateway.paused=enabled==='0'
  return {mode,shop,gateway}
}

export async function bindEnvironment(pool:Pool,config:ReturnType<typeof paymentEnvironment>) {
  const {mode,shop,gateway}=config
  await transaction(pool,async db=>{
    await db.query('LOCK TABLE payment_environment IN EXCLUSIVE MODE')
    const {rows:[current]}=await db.query('SELECT mode,shop_id FROM payment_environment')
    if (current && (current.mode!==mode || (current.shop_id && shop && current.shop_id!==shop)))
      throw Error('Payment database belongs to another mode or shop. Use a separate database.')
    if (!gateway) return
    // Verify the first binding before committing it, and every live startup.
    if (!current?.shop_id || mode==='live') await gateway.verify!()
    await db.query(`INSERT INTO payment_environment(mode,shop_id) VALUES($1,$2)
      ON CONFLICT(singleton) DO UPDATE SET shop_id=excluded.shop_id`,[mode,shop])
  })
}
