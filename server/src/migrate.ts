import { Pool } from 'pg'
import { migrate } from './db'

if (!process.env.DATABASE_URL && !(process.env.PGHOST && process.env.PGDATABASE && process.env.PGUSER && process.env.PGPASSWORD)) {
  throw Error('Set DATABASE_URL or PGHOST, PGDATABASE, PGUSER and PGPASSWORD')
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
try { await migrate(pool) } finally { await pool.end() }
