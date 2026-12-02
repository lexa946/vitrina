import { randomBytes } from 'node:crypto'
import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { Pool } from 'pg'

export function probeDependencies() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? 'postgresql://vitrina_probe:local-vitrina-probe-db@127.0.0.1:55443/vitrina_probe' })
  const client = new S3Client({
    region: 'us-east-1', endpoint: process.env.CABINET_S3_ENDPOINT ?? 'http://127.0.0.1:58335', forcePathStyle: true,
    credentials: { accessKeyId: 'vitrina-local-probe', secretAccessKey: 'local-vitrina-probe-s3' },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  })
  return { pool, client, bucket: 'vitrina-probe', journalBucket: 'vitrina-probe-journal',
    origin: process.env.CABINET_ORIGIN ?? 'http://localhost:5180', testLoginSecret: randomBytes(32).toString('hex') }
}

export async function awaitBuckets({ client, bucket, journalBucket }: ReturnType<typeof probeDependencies>) {
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      for (const name of [bucket, journalBucket]) {
        await client.send(new HeadBucketCommand({ Bucket: name }), { abortSignal: AbortSignal.timeout(1500) })
      }
      return
    } catch {
      await new Promise(resolve => setTimeout(resolve, 500))
    }
  }
  throw Error('Local S3 buckets are unavailable')
}
