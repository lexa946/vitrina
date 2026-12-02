import { createCabinet } from './app'
import { migrate } from './db'
import { awaitBuckets, probeDependencies } from './probe-config'

if (process.env.CABINET_TEST_AUTH !== '1') throw Error('Set CABINET_TEST_AUTH=1 to enable local test codes')
const options = probeDependencies()
await migrate(options.pool)
await awaitBuckets(options)
const app = createCabinet({ ...options, editorV2Write: process.env.CABINET_EDITOR_V2_WRITE !== '0' })
app.addHook('onClose', async () => { options.client.destroy(); await options.pool.end() })
process.on('SIGINT', () => void app.close())
process.on('SIGTERM', () => void app.close())
const address = await app.listen({ port: 5181, host: process.env.CABINET_HOST ?? '127.0.0.1' })
console.log(`Cabinet API on ${address} (local test codes enabled)`)
