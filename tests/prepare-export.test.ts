import { beforeEach, expect, it, vi } from 'vitest'
import { newProject, type Source } from '../src/model'
import { prepareExport, type ExportProgress } from '../src/export/prepare-export'
import type { Encoded } from '../src/rendering/worker'
import { work } from '../src/rendering/worker-client'

vi.mock('../src/rendering/worker-client', () => ({ work: vi.fn() }))
const worker = vi.mocked(work)
const zip = new Blob(['archive'], { type: 'application/zip' })
const encoded: Encoded = {
  blob: new Blob(['encoded']),
  bytes: 7,
  issue: null,
  thumb: new Blob(['thumbnail']),
}

function fixture() {
  const project = newProject('offset')
  const sources = new Map<string, Source>()
  for (const id of ['a', 'b', 'c']) {
    const blob = new Blob([id], { type: 'image/png' })
    sources.set(id, {
      id, draftId: project.id, blob, name: `${id}.png`, mime: 'image/png',
      byteLength: blob.size, sha256: id, rawWidth: 1080, rawHeight: 1920, width: 1080, height: 1920,
    })
    project.frames.push({ id: `frame-${id}`, sourceId: id, title: '' })
  }
  return { project, sources, controller: new AbortController(), progress: vi.fn<(state: ExportProgress) => void>() }
}

beforeEach(() => worker.mockReset())

it('archives in project order and keeps composition and duplicate warnings attached to their frames', async () => {
  const { project, sources, controller, progress } = fixture()
  project.series.exportFormat = 'jpg'
  project.frames.reverse()
  sources.get('a')!.sha256 = 'c'
  worker.mockResolvedValueOnce({ ...encoded, warnings: [{ code: 'TEXT_CLIPPED', params: { field: 'title' } }] })
    .mockResolvedValueOnce(encoded).mockResolvedValueOnce(encoded).mockResolvedValueOnce(zip)

  const result = await prepareExport(project, sources, controller.signal, progress)

  expect(result).toMatchObject({
    phase: 'ready', zip,
    rows: [
      { id: 'frame-c', name: '01-frame.jpg' },
      { id: 'frame-b', name: '02-frame.jpg' },
      { id: 'frame-a', name: '03-frame.jpg' },
    ],
    issues: [
      { code: 'TEXT_CLIPPED', severity: 'warning', frameId: 'frame-c', params: { field: 'title' } },
      { code: 'DUPLICATE_SOURCE', severity: 'warning', frameId: 'frame-a', params: { firstFrame: 'frame-c' } },
    ],
  })
  expect(worker).toHaveBeenLastCalledWith('archive', {
    files: ['01-frame.jpg', '02-frame.jpg', '03-frame.jpg'].map(name => ({ name, blob: encoded.blob })),
  }, controller.signal, 1)
  expect(progress.mock.calls.map(([state]) => [state.phase, state.rows.length])).toEqual([
    ['preparing', 0], ['preparing', 1], ['preparing', 2], ['preparing', 3], ['packing', 3],
  ])
})

it('blocks ZIP when the worker rejects a frame at 3 000 001 bytes', async () => {
  const { project, sources, controller, progress } = fixture()
  worker.mockResolvedValueOnce({ ...encoded, bytes: 3_000_000 })
    .mockResolvedValueOnce({ ...encoded, bytes: 3_000_001, blob: null, issue: 'OverLimit' })
    .mockResolvedValueOnce(encoded)

  const result = await prepareExport(project, sources, controller.signal, progress)

  expect(result).toMatchObject({
    phase: 'invalid',
    rows: [{ bytes: 3_000_000, issue: null }, { bytes: 3_000_001, issue: 'OverLimit' }, { issue: null }],
    issues: [{ code: 'OVER_LIMIT', severity: 'error', frameId: 'frame-b', params: { name: '02-frame.png', bytes: 3_000_001 } }],
  })
  expect(worker.mock.calls.map(([task]) => task)).toEqual(['encode', 'encode', 'encode'])
})

it('reports a worker failure on its frame and allows a fresh attempt', async () => {
  const { project, sources, controller, progress } = fixture()
  worker.mockResolvedValueOnce(encoded).mockRejectedValueOnce(Error('WorkerFailed'))
  await expect(prepareExport(project, sources, controller.signal, progress)).resolves.toMatchObject({
    phase: 'error', frameId: 'frame-b',
    rows: [{ id: 'frame-a' }, { id: 'frame-b', name: '02-frame.png', issue: 'RENDER_FAILED' }],
  })

  worker.mockResolvedValueOnce(encoded).mockResolvedValueOnce(encoded)
    .mockResolvedValueOnce(encoded).mockResolvedValueOnce(zip)
  await expect(prepareExport(project, sources, new AbortController().signal, progress)).resolves.toMatchObject({
    phase: 'ready', issues: [], zip,
  })
})

it.each([
  ['hash', 'digest', 0],
  ['encode', encoded, 0],
  ['archive', zip, 3],
] as const)('discards a late %s result after cancellation', async (task, response, completedFrames) => {
  const { project, sources, controller, progress } = fixture()
  if (task === 'hash') delete sources.get('a')!.sha256
  for (let index = 0; index < completedFrames; index++) worker.mockResolvedValueOnce(encoded)
  let release!: (value: typeof response) => void
  worker.mockReturnValueOnce(new Promise(resolve => { release = resolve }))

  const pending = prepareExport(project, sources, controller.signal, progress)
  await vi.waitFor(() => expect(worker.mock.lastCall?.[0]).toBe(task))
  const published = progress.mock.calls.length
  controller.abort()
  release(response)

  await expect(pending).resolves.toBeNull()
  expect(progress).toHaveBeenCalledTimes(published)
  expect(worker).toHaveBeenCalledTimes(completedFrames + 1)
})
