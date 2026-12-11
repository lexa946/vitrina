import type { FastifyReply, FastifyRequest } from 'fastify'
import { CabinetError, parse, revision } from './contracts'
import type { Result } from './operations'
import type { Head } from './projects'

export function expectedRevision(request: FastifyRequest) {
  const raw = request.headers['if-match']
  const match = typeof raw === 'string' && /^"([1-9][0-9]{0,9})"$/.exec(raw)
  if (!match) throw new CabinetError(428, 'ExpectedRevisionRequired')
  return parse(revision, Number(match[1]), 'InvalidRevision')
}

export const ok = <T>(body: T, status = 200): Result<T> => ({ status, body })
export const respond = (reply: FastifyReply, result: Result<unknown>) => reply.code(result.status).send(result.body)
export const headResponse = (reply: FastifyReply, head: Head, status = 200) =>
  reply.code(status).header('ETag', `"${head.revision}"`).send(head)
