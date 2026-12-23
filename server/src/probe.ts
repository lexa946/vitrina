import { paymentEnvironment,bindEnvironment } from './payment-environment'
import { createCabinet } from './app'
import { migrate } from './db'
import { awaitBuckets, probeDependencies } from './probe-config'

import { mailers } from './mailer'
const options = probeDependencies()
const payments=paymentEnvironment(process.env,options.origin)
const {sendCode,notify,sendReceipt} = mailers(process.env, options.origin)
await migrate(options.pool)
await bindEnvironment(options.pool,payments)
await awaitBuckets(options)
const app = createCabinet({ ...options, sendCode, notify, sendReceipt,
  gateway: payments.gateway,
  localTestAuth: process.env.CABINET_TEST_AUTH === '1' && process.env.SKRINPAK_BIND_IP === '127.0.0.1',
  adminEmails: process.env.ADMIN_EMAILS, analyticsSecret: process.env.ANALYTICS_SECRET, editorV2Write: process.env.CABINET_EDITOR_V2_WRITE !== '0' })
app.addHook('onClose', async () => { options.client.destroy(); await options.pool.end() })
process.on('SIGINT', () => void app.close())
process.on('SIGTERM', () => void app.close())
const address = await app.listen({ port: 5181, host: process.env.CABINET_HOST ?? '127.0.0.1' })
console.log(`Cabinet API on ${address}`)
