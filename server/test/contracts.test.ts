import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { canonical } from '../src/operations'
import { createProjectBody, parseSnapshot, snapshot } from '../src/contracts'
import { decode } from '../src/decode'

test('snapshot rejects unknown contracts, repeated frame IDs and mismatched crops', () => {
  const project = {
    schemaVersion: 1, projectName: '  Первый релиз  ', template: { id: 'clean', version: 1 },
    series: { appName: 'Пункт', gradientOverride: null, exportFormat: 'png' },
    frames: [], thumbnailAssetId: null,
  }
  assert.equal(snapshot.parse(project).projectName, 'Первый релиз')
  const withBlank = { ...project, series: { ...project.series, frameCount: 4, emptyFrames: { 3: { title: 'Кадр' } } } }
  assert.deepEqual(snapshot.parse(withBlank).series.emptyFrames, withBlank.series.emptyFrames)
  assert.equal(snapshot.safeParse({ ...project, series: { ...project.series, emptyFrames: { 10: { title: '' } } } }).success, false)
  for (const frameCount of [2, 3, 5.5, 10, 11]) {
    const result = snapshot.safeParse({ ...project, series: { ...project.series, frameCount } })
    assert.equal(result.success, frameCount === 3 || frameCount === 10)
  }
  const custom = { backgroundStart: '#123456', backgroundEnd: '#345678', heading: '#abcdef', index: '#112233' }
  const palettes = { clean: { selected: 'custom', custom }, offset: { selected: 'ocean', custom } }
  const stored = { ...project, series: { ...project.series, palettes } }
  assert.deepEqual(snapshot.parse(stored).series.palettes, palettes)
  assert.equal(snapshot.safeParse({ ...project, series: { ...project.series,
    palettes: { clean: { selected: 'custom' } } } }).success, false)
  assert.equal(createProjectBody.safeParse({ ...project, ownerId: randomUUID() }).success, false)
  const frame = { id: randomUUID(), sourceId: randomUUID(), title: '', sideText: '' }
  assert.equal(snapshot.safeParse({ ...project, frames: [frame, frame], thumbnailAssetId: randomUUID() }).success, false)
  assert.equal(snapshot.safeParse({ ...project, frames: [frame] }).success, false)
  assert.equal(snapshot.safeParse({ ...project, frames: [{ ...frame, detail: {
    sourceId: randomUUID(), rect: { x: 0, y: 0, width: .3, height: .1 },
  } }], thumbnailAssetId: randomUUID() }).success, false)
  assert.equal(snapshot.safeParse({ ...project, template: { id: 'clean', version: 2 } }).success, false)
  assert.equal(canonical({ b: 2, a: ['x', 'y'] }), canonical({ a: ['x', 'y'], b: 2 }))
  assert.notEqual(canonical({ a: ['x', 'y'], b: 2 }), canonical({ a: ['y', 'x'], b: 2 }))
})

test('v2 reads hidden callouts and validates source and placement references', () => {
  const sourceId = randomUUID()
  const rect = { x: .1, y: .1, width: .3, height: .2 }
  const frame = {
    id: randomUUID(), sourceId, title: '', sideText: 'Сохранённая подпись',
    detail: { sourceId, rect },
    fit: { sourceId, rect, placements: { 'clean@1': { zoom: 2, offsetX: 0, offsetY: -.2 } } },
  }
  const project = {
    schemaVersion: 2, projectName: 'Новый релиз', template: { id: 'frameless', version: 1 },
    series: { appName: '', gradientOverride: null, exportFormat: 'png' },
    frames: [frame], thumbnailAssetId: randomUUID(),
  }
  assert.deepEqual(parseSnapshot(project).frames[0], frame)
  assert.throws(() => parseSnapshot({ ...project, frames: [{ ...frame, fit: { ...frame.fit, sourceId: randomUUID() } }] }),
    { code: 'InvalidFit' })
  assert.throws(() => parseSnapshot({ ...project, schemaVersion: 1 }))
})

test('V3 retains inactive template settings and checks their frame references', () => {
  const frame = { id: randomUUID(), sourceId: randomUUID(), title: '' }
  const project = {
    schemaVersion: 2, projectName: 'Шаблоны', template: { id: 'panorama', version: 1 },
    series: { appName: '', gradientOverride: null, exportFormat: 'png', v3: { count: 4 } },
    frames: [frame], thumbnailAssetId: randomUUID(),
  }
  assert.deepEqual(parseSnapshot(project).series, project.series)
  const series = { ...project.series, frameColors: { appLabel: '#123456', index: '#abcdef', sideText: '#112233', line: '#334455' },
    v3: { count: 4, palette: 'forest', colorsByPalette: { forest: { secondaryHeading: '#fa02e9', appLabel: '#773344' } } } }
  assert.deepEqual(parseSnapshot({ ...project, template: { id: 'acid-accent', version: 1 }, series }).series, series)
  const geometry = { count: 5, palette: 'alternative', slots: { '0': frame.id }, texts: { '0': 'День' } }
  const withSettings = (v3ByTemplate: object) => ({ ...project, series: { ...project.series, v3ByTemplate } })
  assert.deepEqual(parseSnapshot(withSettings({ geometry })).series, { ...project.series, v3ByTemplate: { geometry } })
  assert.equal(snapshot.safeParse(withSettings({ panorama: geometry })).success, false)
  assert.equal(snapshot.safeParse(withSettings({ geometry: { ...geometry, slots: { '0': randomUUID() } } })).success, false)
})

test('libvips checks actual pixels and server preserves oriented sizes for EXIF 1–8', async () => {
  const image = sharp({ create: { width: 40, height: 20, channels: 3, background: '#1461ab' } })
  for (let orientation = 1; orientation <= 8; orientation++) {
    const jpeg = await image.clone().withMetadata({ orientation }).jpeg().toBuffer()
    const result = await decode(jpeg, 'source')
    assert.deepEqual(result, { rawWidth: 40, rawHeight: 20, mime: 'image/jpeg',
      width: orientation >= 5 ? 20 : 40, height: orientation >= 5 ? 40 : 20 })
  }
  const png = await image.clone().png().toBuffer()
  function chunk(name: string, value: Buffer) {
    const data = Buffer.alloc(value.length + 12)
    data.writeUInt32BE(value.length)
    data.write(name, 4)
    value.copy(data, 8)
    data.writeUInt32BE(crc32(data.subarray(4, -4)), data.length - 4)
    return data
  }
  const withChunks = (...chunks: Buffer[]) => Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)])
  for (let orientation = 1; orientation <= 8; orientation++) {
    const exif = Buffer.from([73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0])
    assert.deepEqual(await decode(withChunks(chunk('eXIf', exif)), 'source'), { rawWidth: 40, rawHeight: 20,
      mime: 'image/png', width: orientation >= 5 ? 20 : 40, height: orientation >= 5 ? 40 : 20 })
  }
  const animation = Buffer.alloc(8)
  animation.writeUInt32BE(1)
  const frame = Buffer.alloc(26)
  frame.writeUInt32BE(40, 4)
  frame.writeUInt32BE(20, 8)
  assert.deepEqual(await decode(withChunks(chunk('acTL', animation), chunk('fcTL', frame)), 'source'),
    { mime: 'image/png', rawWidth: 40, rawHeight: 20, width: 40, height: 20 })
  await assert.rejects(decode(png.subarray(0, 40), 'source'), { message: 'InvalidImage' })
  const oversized = Buffer.from(png)
  oversized.writeUInt32BE(9000, 16)
  await assert.rejects(decode(oversized, 'source'), { message: 'InvalidImage' })
  const thumb = await image.resize(180, 320, { fit: 'fill' }).jpeg().toBuffer()
  const result = await decode(thumb, 'thumbnail')
  assert.equal(result.width, 180)
  assert.equal(result.height, 320)
  await assert.rejects(decode(png, 'thumbnail'), { message: 'InvalidImage' })
})

test('Neon Events accepts project creation and V3 snapshots', () => {
  const template = { id: 'neon-events', version: 1 }
  const projectName = 'Новый проект'
  assert.deepEqual(createProjectBody.parse({ projectName, template }), { projectName, template })
  const project = { schemaVersion: 2, projectName, template,
    series: { appName: '', gradientOverride: null, exportFormat: 'png', v3: { count: 4 } },
    frames: [], thumbnailAssetId: null }
  assert.deepEqual(parseSnapshot(project), project)
})
