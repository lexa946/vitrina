import { adaptPhone } from '../src/rendering/render-series'
import { encodeSnapshot } from '../src/project-codec'
import { describe, expect, it, vi } from 'vitest'
import { apply, compactSnapshot, newProject, recordEdit, sourcesAfterCommand, trimHistory, undoRedo, type Project, type Source } from '../src/model'
import { decodeSource, validateOutput } from '../src/rendering/images'
import { compose, contain } from '../src/templates/templates'
import { wrapText } from '../src/rendering/render'
import { cropAspect, cropRect, validCrop } from '../src/editor/crop'

const source = (id: string, byteLength = 1): Source => ({
  id, draftId: 'draft', blob: new Blob(['x']), name: id, byteLength, mime: 'image/png',
  rawWidth: 1080, rawHeight: 1920, width: 1080, height: 1920,
})

const project = () => apply(newProject('clean'), { type: 'add', sources: ['a', 'b', 'c'].map(id => source(id)) })
function png(bytes: number, width = 1080) {
  const array = new Uint8Array(bytes)
  array.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(array.buffer)
  view.setUint32(16, width)
  view.setUint32(20, 1920)
  return new Blob([array], { type: 'image/png' })
}

describe('Модель', () => {
  it('удерживает исходники для undo и redo и освобождает их после очистки истории', () => {
    const before = project()
    const snapshot = { project: before, past: [], future: [] }
    const files = new Map(['a', 'b', 'c', 'unused'].map(id => [id, source(id)]))
    const replacement = { type: 'replace' as const, id: 'a', source: source('new') }
    const edited = recordEdit(snapshot, apply(before, replacement))
    const retained = compactSnapshot(edited, sourcesAfterCommand(files, replacement))
    expect([...retained.sources.keys()]).toEqual(['a', 'b', 'c', 'new'])
    expect(compactSnapshot(undoRedo(retained.snapshot, 'past'), retained.sources).sources.has('new')).toBe(true)
    expect([...compactSnapshot({ ...edited, past: [] }, retained.sources).sources.keys()]).toEqual(['b', 'c', 'new'])
  })

  it('сохраняет ID, заголовок и подпись при переносе и замене, очищает выноску', () => {
    const a = project()
    a.frames[1] = {
      ...a.frames[1], title: 'Второй', sideText: 'Подпись',
      detail: { sourceId: 'b', rect: { x: 0, y: 0, width: .3, height: .2 } },
    }
    const moved = apply(a, { type: 'move', id: 'b', to: 0 })
    expect(moved.frames[0]).toBe(a.frames[1])
    const replaced = apply(moved, { type: 'replace', id: 'b', source: source('new') })
    expect(replaced.frames[0]).toEqual({ id: 'b', sourceId: 'new', title: 'Второй', sideText: 'Подпись', detail: undefined })
  })

  it('сохраняет формат при отмене и повторе', () => {
    const before = project()
    const edited = apply(before, { type: 'appName', value: 'Серия' })
    const formatted = apply(edited, { type: 'format', value: 'jpg' })
    const undo = undoRedo({ project: formatted, past: [before], future: [] }, 'past')
    expect(undo.project.series).toEqual({ appName: '', gradientOverride: null, exportFormat: 'jpg' })
    expect(undoRedo(undo, 'future').project).toEqual(formatted)
  })

  it('заменяет файл вместе с подгонкой одним шагом истории', () => {
    const before = apply(project(), { type: 'text', id: 'a', field: 'title', value: 'Сохраняется' })
    const replacement = source('new')
    const command = { type: 'replaceFit' as const, id: 'a', source: replacement, template: 'clean' as const,
      value: { rect: { x: .1, y: .1, width: .8, height: .8 },
        placement: { zoom: 1.5, offsetX: .2, offsetY: 0 } } }
    const after = apply(before, command)
    expect(after.frames[0].sourceId).toBe('new')
    expect(after.frames[0].title).toBe('Сохраняется')
    expect(after.frames[0].fit?.rect).toEqual(command.value.rect)
    expect(sourcesAfterCommand(new Map([['a', source('a')]]), command).has('new')).toBe(true)
    const edited = recordEdit({ project: before, past: [], future: [] }, after)
    expect(encodeSnapshot(edited).project).toEqual(after)
    expect(undoRedo(edited, 'past').project).toEqual({ ...before, schemaVersion: 2 })
    expect(undoRedo(undoRedo(edited, 'past'), 'future').project).toEqual(after)
  })

  it('переносит обрезку исходника между сценами, хранит размещение и очищает его при замене', () => {
    const rect = { x: .125, y: .25, width: .5, height: .4 }
    const placement = { zoom: 2, offsetX: .25, offsetY: -.3 }
    for (const [width, height] of [[1080, 1920], [2000, 2000], [2200, 1100], [1920, 1080]]) {
      const current = { ...source('a'), width, height }
      const original = apply(project(), { type: 'text', id: 'a', field: 'title', value: 'Сохраняется' })
      const fitted = apply(original, { type: 'fit', template: 'clean', id: 'a', source: current, value: { rect, placement } })
      const first = compose(fitted.template, fitted.frames[0], current, fitted.series, 0, 3)
      expect(first.sourceRect).toEqual({ x: width / 8, y: height / 4, width: width / 2, height: height * .4 })
      expect(first.image.width).toBeCloseTo(contain(first.box, width * .5, height * .4).width * 2)
      for (const id of ['offset', 'detail', 'frameless', 'title-bottom'] as const) {
        const switched = apply(fitted, { type: 'template', id, base: fitted })
        const scene = compose(switched.template, switched.frames[0], current, switched.series, 0, 3)
        expect(scene.deviceFrame).toBe(id !== 'frameless')
        expect(switched.frames).toBe(fitted.frames)
        expect(scene.sourceRect).toEqual(first.sourceRect)
        expect(scene.image).toEqual(contain(scene.box, width * .5, height * .4))
        expect(undoRedo({ project: switched, past: [fitted], future: [] }, 'past').project).toEqual(fitted)
      }
      expect(apply(fitted, { type: 'replace', id: 'a', source: source('new') }).frames[0].fit).toBeUndefined()
    }
  })

  it('ограничивает число снимков и вес Blob истории без учёта текущей серии', () => {
    const active = project()
    const past: Project[] = Array.from({ length: 22 }, () => active)
    expect(trimHistory({ project: active, past, future: [] }, new Map()).past).toHaveLength(20)
    const old = apply(active, { type: 'replace', id: 'a', source: source('old') })
    const sources = new Map([['old', source('old', 40_000_001)], ['a', source('a', 50_000_000)]])
    expect(trimHistory({ project: active, past: [old, active], future: [] }, sources).past).toEqual([active])
  })
})

describe('Сцена A', () => {
  it('заполняет рамку по ширине для iPhone 13 без искажения пропорций', () => {
    const p = project()
    const { image, box } = compose(p.template, p.frames[0], { width: 1170, height: 2532 }, p.series, 0, 3)
    expect(box.width).toBeLessThan(177.6)
    expect(image.height).toBeCloseTo(box.height)
    expect(image.x).toBeCloseTo(box.x)
    expect(image.width).toBeCloseTo(box.width)
    expect(image.height / image.width).toBeCloseTo(2532 / 1170)
    expect(image.y + image.height / 2).toBeCloseTo(box.y + box.height / 2)
  })

  it('сохраняет геометрию, пропорции, номер и позиционный цикл', () => {
    const p = project()
    const frame = { ...p.frames[0], title: 'День под\nконтролем' }
    const scene = compose(p.template, frame, source('a'), p.series, 0, 5)
    expect([scene.box.x * 4, scene.box.y * 4]).toEqual([188, 596])
    expect((scene.title.x + scene.title.width / 2) * 4).toBe(540)
    expect(scene.header.index).toBe('01 / 05')
    expect(compose(p.template, frame, source('a'), p.series, 5, 10).decoration).toBe(scene.decoration)
    const wide = contain({ x: 0, y: 0, width: 100, height: 120 }, 300, 100)
    expect([wide.x, wide.width]).toEqual([0, 100])
    expect(wide.y).toBeCloseTo(60 - 50 / 3)
    expect(wide.height).toBeCloseTo(100 / 3)
  })

  it('сохраняет кириллицу, явные пустые строки и неразрывную группу', () => {
    const measure = (str: string) => str.length
    expect(wrapText('Ёж 9\n\nё-ж\nabcdef\na\u00a0b\u00a0c', 4, measure)).toEqual([
      'Ёж 9', '', 'ё-ж', 'abcd', 'ef', 'a\u00a0b\u00a0c',
    ])
  })

  it('поворачивает исходник «Сдвига» вокруг центра и сохраняет подпись на координатах холста', () => {
    const p = newProject('offset')
    const frame = { id: 'a', sourceId: 'a', title: '', sideText: 'Задачи\nсегодня' }
    const scene = compose(p.template, frame, source('a'), p.series, 0, 3)
    expect(scene.rotation).toEqual({ degrees: -10, x: 207.6, y: 346.06665 })
    const iphone = compose(p.template, frame, { width: 1170, height: 2532 }, p.series, 0, 3)
    const angle = -Math.PI / 18
    for (const { box, rotation } of [scene, iphone]) {
      expect(rotation.x - (box.width * Math.cos(angle) - box.height * Math.sin(angle)) / 2).toBeCloseTo(90.41, 0)
      expect(rotation.y - (box.width * Math.sin(angle) + box.height * Math.cos(angle)) / 2).toBeCloseTo(203.18, 0)
      expect(box.height).toBeCloseTo(322.1333)
    }
    expect(scene.title.align).toBe('left')
    expect(scene.sideText).toMatchObject({ x: 18, y: 218, width: 64, bottom: 340, text: 'Задачи\nсегодня' })
    expect(compose(p.template, frame, source('a'), p.series, 8, 10).decoration).toBe(scene.decoration)
    const empty = { ...frame, sideText: undefined }
    expect(compose(p.template, empty, source('a'), p.series, 0, 5).sideText?.text).toBe('')
    expect(compose(p.template, empty, source('a'), p.series, 0, 5, true).sideText?.text).toBe('Задачи на день')
    expect(compose(p.template, empty, source('a'), p.series, 4, 5, true).sideText?.text).toBe('')
  })

  it('хранит область в долях ориентированного растра и гасит выноску при замене', () => {
    const p = apply(newProject('detail'), { type: 'add', sources: [source('a')] })
    const image = { ...source('a'), width: 1920, height: 1080 }
    const rect = cropRect(image, .95, .15, .55)
    expect(rect.width * image.width / (rect.height * image.height)).toBeCloseTo(cropAspect)
    expect(validCrop(rect, image)).toBe(true)
    expect(validCrop({ ...rect, height: .7 }, image)).toBe(false)
    expect(() => apply(p, { type: 'crop', id: 'a', source: image, rect: { ...rect, x: 1 } })).toThrow('InvalidCrop')
    const edited = apply(p, { type: 'crop', id: 'a', source: image, rect })
    const frame = edited.frames[0]
    const scene = compose(p.template, frame, image, p.series, 0, 10)
    expect(scene.callout).toMatchObject({ crop: rect, x: 18, y: 278, imageWidth: 226, imageHeight: 73 })
    const customized = apply(edited, { type: 'palette', value: { selected: 'custom', custom: {
      ...scene.colors, backgroundStart: '#102030', accent: '#225588', violet: '#998877', secondaryAccent: '#FFAABB',
    } } })
    expect(compose(p.template, frame, image, customized.series, 0, 10)).toMatchObject({
      gradient: { first: '#102030', last: scene.gradient.last }, decoration: undefined,
      colors: { accent: '#225588', violet: '#998877' }, callout: { fill: '#FFAABB', crop: rect },
    })
    expect(scene.phoneOpacity).toBe(.72)
    expect(compose(p.template, frame, image, p.series, 5, 10).decoration).toBe(scene.decoration)
    expect(compose(p.template, { ...frame, sourceId: 'b' }, source('b'), p.series, 0, 10).callout?.crop).toBeNull()
    const replaced = apply(edited, { type: 'replace', id: 'a', source: source('b') })
    expect(replaced.frames[0].detail).toBeUndefined()
    expect(apply(replaced, { type: 'crop', id: 'a', source: image, rect })).toBe(replaced)
    expect(compose(p.template, p.frames[0], image, p.series, 2, 5, true).callout?.demoText?.value).toBe('8 из 12 задач')
    expect(compose(p.template, p.frames[0], image, p.series, 3, 5, true).callout?.demoText).toBeUndefined()
  })
})

describe('Границы файлов B', () => {
  it('отклоняет слишком тяжёлый файл или заголовок до декода', async () => {
    const create = vi.fn()
    vi.stubGlobal('createImageBitmap', create)
    try {
      await expect(decodeSource(png(12_000_001))).rejects.toThrow('InputBytes')
      await expect(decodeSource(png(64, 9000))).rejects.toThrow('InputDimensions')
      expect(create).not.toHaveBeenCalled()
    } finally { vi.unstubAllGlobals() }
  })

  it('принимает ровно 3 000 000 байт и отклоняет следующий байт', async () => {
    await expect(validateOutput(png(3_000_000), 'png')).resolves.toBeNull()
    await expect(validateOutput(png(3_000_001), 'png')).resolves.toBe('OverLimit')
    await expect(validateOutput(png(3_000_000), 'jpg')).resolves.toBe('WRONG_FORMAT')
  })
})

it('resizes a projected phone around its center including the bezel', () => {
  const phone = { x: 0, y: 0, width: 120, height: 200, screenInset: 10, source: '', rotationDegrees: 0,
    displayQuad: [[10, 10], [110, 10], [110, 190], [10, 190]] }
  const fitted = adaptPhone(phone, { width: 1170, height: 2532 })
  expect((fitted.width - 20) / (fitted.height - 20)).toBeCloseTo(1170 / 2532)
  expect(fitted.x + fitted.width / 2).toBeCloseTo(60)
  expect(fitted.displayQuad?.[0][0]).toBeCloseTo(fitted.x + 10)
  expect(fitted.displayQuad?.[2][0]).toBeCloseTo(fitted.x + fitted.width - 10)
})

it.each([-200, 600])('preserves the original close-up at y=%i', y => {
  const phone = { x: 0, y, width: 820, height: 1500, screenInset: 10, source: '', rotationDegrees: 0,
    displayQuad: [[10, y], [810, y], [810, y + 1500], [10, y + 1500]] }
  const fitted = adaptPhone(phone, { width: 1170, height: 2532 })
  expect(fitted.displayQuad!.map(point => point[1])).toEqual([y, y, y + 1500, y + 1500])
  expect(fitted.height).toBe(phone.height)
})

it.each([['detail', 160, 320], ['frameless', 102, 1479.111 / 4]] as const)(
  'preserves the original vertical composition of %s', (id, y, height) => {
    const p = newProject(id)
    const { box } = compose(p.template, project().frames[0], { width: 1170, height: 2532 }, p.series, 0, 3)
    expect(box.y).toBeCloseTo(y)
    expect(box.height).toBeCloseTo(height)
  },
)
