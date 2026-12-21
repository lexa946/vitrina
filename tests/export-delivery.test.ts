import { afterEach, expect, test, vi } from 'vitest'
import { exportDelivery } from '../src/cabinet/export-delivery'
import { api } from '../src/cabinet/api'

vi.mock('../src/cabinet/api', () => ({ api: vi.fn(), ApiError: class extends Error {} }))
const credentials = (id: string) => ({ account: { id, email: id + '@example.test', isAdmin: false }, csrf: 'sample' })
const item = { projectId: 'project', revision: 1, renderRevision: 1 }

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

test('changing accounts cancels an outstanding export without notifying the new owner', async () => {
  const dispatchEvent = vi.fn()
  vi.stubGlobal('window', { dispatchEvent })
  const pending = Promise.withResolvers<void>()
  vi.mocked(api).mockReturnValueOnce(pending.promise)
  const queue = exportDelivery(vi.fn())
  queue.updateExportAccount(credentials('first'))
  queue.enqueue(item)
  const signal = vi.mocked(api).mock.calls[0][1].signal
  queue.updateExportAccount(credentials('second'))
  expect(signal?.aborted).toBe(true)
  pending.resolve()
  await pending.promise
  await queue.deliverExport()
  expect(api).toHaveBeenCalledTimes(1)
  expect(dispatchEvent).not.toHaveBeenCalled()
})

test('retry preserves the original key and acknowledges only once', async () => {
  const dispatchEvent = vi.fn()
  vi.stubGlobal('window', { dispatchEvent })
  vi.mocked(api).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(undefined)
  const queue = exportDelivery(vi.fn())
  queue.enqueue(item)
  queue.updateExportAccount(credentials('first'))
  await Promise.resolve()
  await queue.deliverExport()
  await queue.deliverExport()
  const calls = vi.mocked(api).mock.calls
  expect(calls).toHaveLength(2)
  expect(calls[0][1].key).toBeTruthy()
  expect(calls[1][1].key).toBe(calls[0][1].key)
  expect(dispatchEvent).toHaveBeenCalledTimes(1)
})
