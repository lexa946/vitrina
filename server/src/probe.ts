import { createCabinet } from './app'
import { migrate } from './db'
import { awaitBuckets, probeDependencies } from './probe-config'

if (process.env.CABINET_TEST_AUTH !== '1') throw Error('Set CABINET_TEST_AUTH=1 to enable local test codes')
const options = probeDependencies()
await migrate(options.pool)
await awaitBuckets(options)
const app = createCabinet(options)
app.addHook('onClose', async () => { options.client.destroy(); await options.pool.end() })
process.on('SIGINT', () => void app.close())
process.on('SIGTERM', () => void app.close())
await app.listen({ port: 5181, host: '127.0.0.1' })
console.log('Cabinet API on http://127.0.0.1:5181 (local test codes enabled)')
