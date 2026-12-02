import { readdir, readFile } from 'node:fs/promises'
import type { Pool, PoolClient } from 'pg'

export async function transaction<T>(pool: Pool, action: (db: PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect()
  let releaseError: Error | undefined
  try {
    await db.query('BEGIN')
    const result = await action(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    try { await db.query('ROLLBACK') } catch {
      releaseError = new Error('Rollback failed')
    }
    throw error
  } finally { db.release(releaseError) }
}

export async function migrate(pool: Pool) {
  const folder = new URL('../migrations/', import.meta.url)
  const files = (await readdir(folder)).filter(name => /^\d+_[a-z_]+\.sql$/.test(name)).sort()
  await transaction(pool, async db => {
    await db.query('SELECT pg_advisory_xact_lock(564471512)')
    await db.query('CREATE TABLE IF NOT EXISTS cabinet_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())')
    const applied = new Set((await db.query<{ name: string }>('SELECT name FROM cabinet_migrations')).rows.map(row => row.name))
    for (const file of files) {
      if (applied.has(file)) continue
      await db.query(await readFile(new URL(file, folder), 'utf8'))
      await db.query('INSERT INTO cabinet_migrations (name) VALUES ($1)', [file])
    }
  })
}
