import { createHash, timingSafeEqual } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { Pool, PoolClient } from 'pg'
import { CabinetError } from './contracts'

export const cookieName = '__Host-skrinpak-session'
export const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

export type Session = { proExpiresAt?: Date | null; isPro?: boolean; isAdmin?: boolean; emailVerified: boolean; tokenHash: string; accountId: string; csrf: string; email: string }
type SessionRow = { pro_expires_at: Date | null; is_pro: boolean; email_verified: boolean; account_id: string; csrf: string; email: string }
export const getCookie = (request: FastifyRequest, name = cookieName) => request.headers.cookie?.split(';')
  .map(part => part.trim()).find(part => part.startsWith(`${name}=`))?.slice(name.length + 1)

const activeSession = `
  SELECT s.account_id, s.csrf, s.email_verified, a.email, a.pro_expires_at, cabinet_pro_active(a.is_pro,a.pro_expires_at) AS is_pro
  FROM cabinet_sessions s JOIN cabinet_accounts a ON a.id=s.account_id
  WHERE s.token_hash=$1 AND s.revoked_at IS NULL
    AND s.last_seen > now() - interval '7 days' AND s.created_at > now() - interval '30 days'`

export async function readSession(pool: Pool, request: FastifyRequest): Promise<Session | null> {
  const cookie = getCookie(request)
  if (!cookie || !/^[A-Za-z0-9_-]{43}$/.test(cookie)) return null
  const tokenHash = hash(cookie)
  const { rows: [row] } = await pool.query<SessionRow>(activeSession, [tokenHash])
  if (!row) return null
  await pool.query(`
    UPDATE cabinet_sessions SET last_seen=now()
    WHERE token_hash=$1 AND revoked_at IS NULL AND last_seen < now() - interval '15 minutes'`, [tokenHash])
  return { proExpiresAt: row.pro_expires_at, isPro: row.is_pro, emailVerified: row.email_verified, tokenHash, accountId: row.account_id, csrf: row.csrf, email: row.email }
}

export async function checkSession(db: PoolClient, session: Session) {
  const { rows: [row] } = await db.query<SessionRow>(activeSession + ' FOR UPDATE OF s', [session.tokenHash])
  if (!row || row.account_id !== session.accountId) throw new CabinetError(401, 'SignInRequired')
}

export function checkMutation(request: FastifyRequest, session: Session, origin: string) {
  if (request.headers.origin !== origin) throw new CabinetError(403, 'OriginRejected')
  const submitted = request.headers['x-csrf-token']
  if (typeof submitted !== 'string' || Buffer.byteLength(submitted) !== Buffer.byteLength(session.csrf) ||
    !timingSafeEqual(Buffer.from(submitted), Buffer.from(session.csrf))) throw new CabinetError(403, 'CsrfRejected')
}

export const sessionCookie = (token: string, maxAge: number) =>
  `${cookieName}=${token}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`
