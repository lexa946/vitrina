import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proEnd } from '../../src/cabinet/pro-term'

test('calendar periods clamp at month end in Moscow', () => {
  assert.equal(proEnd(Date.parse('2024-01-30T22:00Z'), {months: 1})?.toISOString(), '2024-02-28T22:00:00.000Z')
  assert.equal(proEnd(Date.parse('2024-02-29T12:00Z'), {months: 12})?.toISOString(), '2025-02-28T12:00:00.000Z')
  assert.equal(proEnd(Date.now(), {}), null)
})
