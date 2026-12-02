import { Pool } from 'pg'
import { migrate } from './db'

if (!process.env.DATABASE_URL) throw Error('DATABASE_URL is required')
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
try { await migrate(pool) } finally { await pool.end() }
