import { test } from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import type { Pool } from 'pg'
import { registerLogin } from '../src/login'
import { CabinetError } from '../src/contracts'
import { loginMailer } from '../src/mailer'

const origin = 'https://example.org'
test('test codes are restricted to local origins', () => {
  assert.throws(() => loginMailer({ CABINET_TEST_AUTH: '1' }, origin))
  assert.equal(loginMailer({ CABINET_TEST_AUTH: '1' }, 'http://localhost:5180'), undefined)
})

test('login sends the code privately and invalidates failed deliveries', async t => {
  const app = Fastify()
  t.after(() => app.close())
  let invalidated = false
  let sent = ''
  const pool = {
    connect: async () => ({
      release() {},
      query: async () => ({ rows: [{ email_count: 0, ip_count: 0, wait: 0 }] }),
    }),
    query: async (sql: string) => { invalidated = sql.includes('SET consumed_at=now() WHERE id=$1') },
  } as unknown as Pool
  app.setErrorHandler((err, _, reply) => {
    if (!(err instanceof CabinetError)) throw err
    return reply.code(err.status).send({ code: err.code })
  })
  registerLogin(app, pool, origin, 'a'.repeat(32), async (email, code) => {
    if (email === 'fail@example.org') throw Error('private SMTP details')
    sent = code
  })
  const issue = (email: string) => app.inject({ method: 'POST', url: '/auth/challenges', headers: { origin }, payload: { email } })
  const response = await issue('user@example.org')
  assert.equal(response.statusCode, 201)
  assert.match(sent, /^\d{6}$/)
  assert.deepEqual(Object.keys(response.json()).sort(), ['challengeId', 'resendAfter'])
  assert.equal(invalidated, false)
  const failure = await issue('fail@example.org')
  assert.equal(failure.statusCode, 503)
  assert.deepEqual(failure.json(), { code: 'EmailDeliveryFailed' })
  assert.equal(invalidated, true)
})
