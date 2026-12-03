import { beforeEach, expect, it, vi } from 'vitest'
import { prepareImport } from '../src/import-batch'
import { work } from '../src/worker-client'
import type { Source } from '../src/model'

vi.mock('../src/worker-client', () => ({ work: vi.fn() }))
const decode = vi.mocked(work)
const file = (name: string) => new File(['image'], name)
const source = { id: 'source' } as Source
const message = (error: unknown) => (error as Error).message

beforeEach(() => decode.mockReset())

it('retains accepted files in a mixed batch and stops decoding when capacity is used', async () => {
  const files = ['bad.png', 'good.png', 'extra.png'].map(file)
  const signal = new AbortController().signal
  decode.mockRejectedValueOnce(Error('DecodeFailed')).mockResolvedValueOnce(source)
  const batch = await prepareImport(files, 'draft', 1, signal, message, 'frame')
  expect(batch?.accepted).toEqual([source])
  expect(batch?.rejected.map(({ name, reason, frameId }) => [name, reason, frameId])).toEqual([
    ['bad.png', 'DecodeFailed', 'frame'], ['extra.png', 'SeriesFull', 'frame'],
  ])
  expect(decode).toHaveBeenCalledTimes(2)
})

it('discards the entire batch if a late result arrives after cancellation', async () => {
  let release!: (value: Source) => void
  const delayed = new Promise<Source>(resolve => { release = resolve })
  const controller = new AbortController()
  decode.mockResolvedValueOnce(source).mockReturnValueOnce(delayed)
  const pending = prepareImport(['first.png', 'late.png', 'unused.png'].map(file), 'draft', 3, controller.signal, message)
  await vi.waitFor(() => expect(decode).toHaveBeenCalledTimes(2))
  controller.abort()
  release(source)
  await expect(pending).resolves.toBeNull()
  expect(decode).toHaveBeenCalledTimes(2)
})
