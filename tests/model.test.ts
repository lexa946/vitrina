import { describe, expect, it, vi } from 'vitest'
import { apply, newProject, trimHistory, undoRedo, type Project, type Source } from '../src/model'
import { decodeSource, validateOutput } from '../src/images'
import { compose, contain } from '../src/templates'
import { wrapText } from '../src/render'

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
    await expect(validateOutput(png(3_000_000), 'jpg')).resolves.toBe('InvalidOutput')
  })
})
