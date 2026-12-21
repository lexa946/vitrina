import { randomUUID } from 'node:crypto'
import { probeDependencies } from '../../server/src/probe-config'

// Seed only newly generated accounts in the bundled local probe.
export async function provisionPro(email: string) {
  if (process.env.SKRINPAK_CABINET_BASE_URL || process.env.DATABASE_URL || process.env.PGHOST) return
  const { pool, client } = probeDependencies()
  try {
    await pool.query('INSERT INTO cabinet_accounts(id,email,is_pro) VALUES($1,$2,true)', [randomUUID(), email])
  } finally {
    client.destroy()
    await pool.end()
  }
}
