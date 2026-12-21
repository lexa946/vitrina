import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { grantSubscription, newlyRefunded } from '../src/subscription'

test('OpenAPI describes checkout, billing history, notifications and administration', async () => {
  const { paths } = JSON.parse(await readFile(new URL('../openapi.json', import.meta.url), 'utf8'))
  for (const [path, method] of [
    ['/billing','get'], ['/billing','post'], ['/billing/webhook','post'],
    ['/billing/renewal','delete'], ['/admin/billing','get'], ['/admin/billing/receipt','post']
  ]) assert.ok(paths[path]?.[method], method + ' ' + path)
  assert.deepEqual(paths['/billing/webhook'].post.security, [])
})

test('opt out before confirmation prevents renewal and a full refund applies once', () => {
  const account = { is_pro: false, pro_expires_at: null, renewal_method: null }
  const order = { consent: true, opted_out: true, recurring: false }
  const grant = grantSubscription(Date.UTC(2025,0,1), account, order, 'saved')
  assert.equal(grant.method, null)
  assert.equal(grant.end?.getTime(), Date.UTC(2026,0,1))
  assert.equal(newlyRefunded(100, 490), true)
  assert.equal(newlyRefunded(490, 490), false)
})
