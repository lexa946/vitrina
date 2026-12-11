import { beforeEach, expect, it, vi } from 'vitest'
import { completeImport, prepareImport, prepareProjectImport } from '../src/editor/import-batch'
import { work } from '../src/rendering/worker-client'
import { apply, newProject, type Source } from '../src/model'
import { sourceSlots } from '../src/templates/series-layout'

vi.mock('../src/rendering/worker-client', () => ({ work: vi.fn() }))
const decode = vi.mocked(work)
const file = (name: string) => new File(['image'], name)
const source = { id: 'source' } as Source
const message = (error: unknown) => (error as Error).message

beforeEach(() => decode.mockReset())

it('retains accepted files in a mixed batch and stops decoding when capacity is used', async () => {
  const files = ['bad.png', 'good.png', 'extra.png'].map(file)
  const signal = new AbortController().signal
  decode.mockRejectedValueOnce(Error('DecodeFailed')).mockResolvedValueOnce(source)
  const target = { kind: 'replace', frameId: 'frame' } as const
  const batch = await prepareImport(files, 'draft', 1, signal, message, target)
  expect(batch?.accepted).toEqual([source])
  expect(batch?.rejected.map(({ name, reason, target }) => [name, reason, target])).toEqual([
    ['bad.png', 'DecodeFailed', target], ['extra.png', 'SeriesFull', target],
  ])
  expect(decode).toHaveBeenCalledTimes(2)
})

it('retains the shared assignment on retry and rejects a stale layout', async () => {
  const project = newProject('panorama')
  project.frames = [{ id: 'existing', sourceId: 'existing', title: '' }]
  const target = { kind: 'slot', key: '2', count: 4, template: 'panorama', projectId: project.id } as const
  decode.mockRejectedValueOnce(Error('DecodeFailed')).mockResolvedValueOnce(source)
  const signal = new AbortController().signal
  const failed = await prepareImport([file('bad.png')], project.id, 1, signal, message, target)
  const retry = failed!.rejected[0].target
  const batch = (await prepareImport([file('good.png')], project.id, 1, signal, message, retry))!
  const result = completeImport(project, retry, batch)
  const updated = apply(project, result.command!)
  expect(sourceSlots(updated, 'panorama').map(slot => slot.frame?.id)).toEqual(['existing', undefined, 'source'])
  const changed = apply(project, { type: 'v3', value: { count: 5 } })
  expect(completeImport(changed, retry, batch).command).toBeUndefined()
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

it('does not apply an import to a project closed while decoding', async () => {
  const project = newProject('clean')
  let release!: (value: Source) => void
  decode.mockReturnValueOnce(new Promise<Source>(resolve => { release = resolve }))
  const pending = prepareProjectImport([file('late.png')], project, { kind: 'add' },
    new AbortController().signal, message, [], undefined, () => undefined)
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  release(source)
  await expect(pending).resolves.toBeNull()
})
