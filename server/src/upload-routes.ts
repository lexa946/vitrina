import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Pool } from 'pg'
import { inputLimits } from '../../src/rendering/images'
import type { Session } from './auth'
import { CabinetError, parse, uploadBody } from './contracts'
import { requireProject } from './project-access'
import { accountTransaction } from './operations'
import { beginUpload, readUpload, storeUpload, type Store } from './uploads'

export function registerUploadRoutes(app: FastifyInstance, { pool, store, access, id }: {
  pool: Pool
  store: Store
  access: (request: FastifyRequest) => Session
  id: (request: FastifyRequest) => string
}) {
  app.post('/uploads', async (request, reply) => {
    const auth = access(request)
    const input = parse(uploadBody, request.body, 'InvalidUpload')
    return reply.code(201).send(await accountTransaction(pool, auth, async db => {
      if (input.scopeKind === 'project') await requireProject(db, auth, input.scopeId)
      return beginUpload(db, auth.accountId, input)
    }))
  })
  app.get('/uploads/:id', request => readUpload(pool, access(request).accountId, id(request)))
  app.put('/uploads/:id/content', { bodyLimit: inputLimits.bytes }, request => {
    if (!Buffer.isBuffer(request.body)) throw new CabinetError(415, 'UnsupportedMediaType')
    return storeUpload(pool, store, access(request), id(request), request.body)
  })
}
