import { expect, test } from 'vitest'
import { drawFrameScene } from '../src/rendering/frame-scene'

test('frame scenes paint in order and replay every layer after the cached base', async () => {
  const calls: string[] = []
  const warnings = [{ code: 'DETAIL_OUTSIDE_CROP' as const, params: {} }]
  const scene = {
    layers: ['background', 'phone', 'text', 'overlay'].map(label => async () => { calls.push(label) }),
    base: { key: 'scene', layerCount: 2 },
    warnings,
  }

  expect(await drawFrameScene(scene)).toEqual(warnings)
  expect(calls.splice(0)).toEqual(['background', 'phone', 'text', 'overlay'])

  await drawFrameScene(scene, async (key, draw) => {
    expect(key).toBe('scene')
    await draw()
    calls.push('cache')
  })
  expect(calls.splice(0)).toEqual(['background', 'phone', 'cache', 'text', 'overlay'])

  expect(await drawFrameScene(scene, async () => { calls.push('restore') })).toEqual(warnings)
  expect(calls).toEqual(['restore', 'text', 'overlay'])
})

test('omits title overflow in both frame and series layouts while retaining other warnings', async () => {
  const warnings = await drawFrameScene({ layers: [], warnings: [
    { code: 'TEXT_CLIPPED', params: { field: 'title' } },
    { code: 'TEXT_CLIPPED', params: { field: 'title', zone: 0 } },
    { code: 'TEXT_CLIPPED', params: { field: 'sideText' } },
    { code: 'MISSING_GLYPHS', params: { field: 'title' } },
  ] })
  expect(warnings).toEqual([
    { code: 'TEXT_CLIPPED', params: { field: 'sideText' } },
    { code: 'MISSING_GLYPHS', params: { field: 'title' } },
  ])
})
