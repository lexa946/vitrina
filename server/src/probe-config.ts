import { randomBytes } from 'node:crypto'
import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3'
import { Pool } from 'pg'

export function probeDependencies() {
  const pool = process.env.PGHOST && !process.env.DATABASE_URL
    ? new Pool()
    : new Pool({ connectionString: process.env.DATABASE_URL ?? `postgresql://skrinpak_probe:local-skrinpak-probe-db@127.0.0.1:${Number(process.env.PROBE_DB_PORT ?? 55443)}/skrinpak_probe` })
  const client = new S3Client({
    region: 'us-east-1', endpoint: process.env.CABINET_S3_ENDPOINT ?? 'http://127.0.0.1:58335', forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY ?? 'skrinpak-local-probe',
      secretAccessKey: process.env.S3_SECRET_KEY ?? 'local-skrinpak-probe-s3',
    },
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  })
  return { pool, client, bucket: 'skrinpak-probe', journalBucket: 'skrinpak-probe-journal',
    origin: process.env.CABINET_ORIGIN ?? 'http://localhost:5180', loginSecret: randomBytes(32).toString('hex') }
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
