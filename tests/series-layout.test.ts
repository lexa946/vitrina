import { describe, expect, it } from 'vitest'
import { apply, newProject } from '../src/model'
import { paletteState, presetColors, projectColors } from '../src/templates/templates'
import { seriesTemplateIds } from '../src/templates/template-registry'
import { assignSlot, decorLabels, paletteFor, resolveSeries, sourceSlots, seriesModel } from '../src/templates/series-layout'
import { recolorBackground, recolorDecor } from '../src/rendering/series-colors'
import { canExport, outputFrames } from '../src/templates/output-frames'
import { frameRenderKey } from '../src/rendering/frame-render-key'

describe('композиции серии', () => {
  it.each([2, 11, 4.5, NaN, Infinity])('игнорирует недопустимое количество кадров %s', count => {
    const project = apply(newProject('geometry'), { type: 'v3', value: { count: 5 } })
    expect(apply(project, { type: 'v3', value: { count } })).toBe(project)
    expect(project.series.v3?.count).toBe(5)
  })

  it.each([3, 10])('принимает граничное количество кадров %i', count => {
    const project = apply(newProject('geometry'), { type: 'v3', value: { count } })
    expect(project.series.v3?.count).toBe(count)
  })

  it.each(seriesTemplateIds)('%s: цвета декора независимы от фона и друг от друга', id => {
    const original = paletteFor(id)
    const roles = Object.keys(decorLabels[id])
    expect(roles.sort()).toEqual(Object.keys(original).filter(role =>
      !['backgroundStart', 'backgroundEnd', 'heading', 'subtitle'].includes(role)).sort())
    const pixel = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16))
    for (const role of roles) {
      const palette = { ...original, [role]: '#12AB34' }
      const background = new Uint8ClampedArray([38, 51, 25, 255, 195, 33, 70, 255])
      const before = background.slice()
      recolorBackground(background, original, palette)
      expect(background).toEqual(before)
      const decor = new Uint8ClampedArray(roles.flatMap(key => [...pixel(original[key]), 180]))
      recolorDecor(decor, original, palette, roles)
      expect([...decor]).toEqual(roles.flatMap(key => [...pixel(palette[key]), 180]))
    }
  })

  it.each([['red-ribbon', '#A54156'], ['acid-accent', '#6B8F3B']] as const)(
    '%s: перекрашивает запечённую линию, не затрагивая основу и прозрачность', (id, line) => {
      const original = paletteFor(id)
      const pixel = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16))
      const base = pixel(original.accent)
      const data = new Uint8ClampedArray([...pixel(line), 255, ...base, 255, 0, 0, 0, 0])
      recolorDecor(data, original, { ...original, secondaryAccent: '#00FF00' }, Object.keys(decorLabels[id]))
      expect([...data]).toEqual([0, 255, 0, 255, ...base, 255, 0, 0, 0, 0])
    })
  it('переиспользует статическую геометрию шаблона', () => {
    expect(seriesModel('geometry', 8)).toBe(seriesModel('geometry', 8))
  })
  it('инвалидирует только выходной кадр с изменённой текстовой зоной', () => {
    const project = newProject('geometry')
    project.series.v3 = { count: 8 }
    const before = outputFrames(project, new Map()).map(frameRenderKey)
    const changed = apply(project, { type: 'v3Text', zone: 2, value: 'Новый заголовок' })
    const after = outputFrames(changed, new Map()).map(frameRenderKey)
    expect(after.flatMap((key, index) => key === before[index] ? [] : [index + 1])).toEqual([3])
  })
  it('проверяет короткую Геометрию по выходным кадрам и заполненности позиций', () => {
    const project = newProject('geometry')
    project.series.v3 = { count: 3 }
    project.frames = ['a', 'b'].map(id => ({ id, sourceId: id, title: '' }))
    expect(canExport(project)).toBe(true)
    expect(canExport(project, new Map())).toBe(false)
    expect(outputFrames(project, new Map()).map(target => target.frame.id)).toEqual(['output-1', 'output-2', 'output-3'])
    project.frames.pop()
    expect(canExport(project)).toBe(false)
  })
  it('переносит прежние ручные цвета в Мою палитру без изменений встроенного пресета', () => {
    const project = newProject('red-ribbon')
    project.series.v3 = { count: 4, palette: 'alternative', colors: { backgroundStart: '#17D43B' } }
    const saved = paletteState('red-ribbon', project.series)
    expect(saved.selected).toBe('custom')
    expect(saved.custom).toEqual({ ...presetColors('red-ribbon', 'alternative'), backgroundStart: '#17D43B' })
    const clean = apply(project, { type: 'palette', value: { ...saved, selected: 'alternative' } })
    expect(projectColors('red-ribbon', clean.series)).toEqual(presetColors('red-ribbon', 'alternative'))
    expect(paletteState('red-ribbon', clean.series).custom).toEqual(saved.custom)
  })
  for (const id of seriesTemplateIds) it(`${id} покрывает длины 3–10 и согласует полосы экспорта`, () => {
    for (let count = 3; count <= 10; count++) {
      const { exports, omitted } = seriesModel(id, count)
      expect(exports.map(tile => tile.frame)).toEqual(Array.from({ length: count }, (_, i) => i + 1))
      expect(exports.every(tile => tile.width === 1080 && tile.height === 1920)).toBe(true)
      const project = newProject(id)
      project.series.v3 = { count }
      const empty = resolveSeries(project, id)
      project.frames = empty.slots.map(({ key }) => ({ id: key, sourceId: key, title: '' }))
      const layout = resolveSeries(project, id)
      expect(canExport(project)).toBe(true)
      expect(outputFrames(project, new Map()).map(target => target.frame.id)).toEqual(layout.frames.map(frame => frame.id))
      for (const slot of layout.slots) {
        const assigned = layout.frames.filter(frame => frame.slots.includes(slot)).map(frame => frame.tile.frame)
        expect(assigned).toEqual(slot.tiles)
      }
      for (let index = 1; index < count; index++) {
        const left = exports[index - 1], right = exports[index]
        const gap = omitted.find(item => item.between[0] === left.frame)
        expect(right.x - left.x - left.width).toBe(gap?.width ?? 0)
        if (gap) expect(gap).toMatchObject({ x: left.x + left.width, between: [left.frame, right.frame], width: 52 })
      }
    }
    expect(seriesModel(id).phones).toHaveLength(3)
  })

  it('сохраняет утверждённые стыки, назначения и лишние файлы', () => {
    const project = newProject('geometry')
    project.frames = ['a', 'b', 'c', 'd'].map(id => ({ id, sourceId: id, title: '' }))
    const slots = sourceSlots(project, 'geometry')
    expect(slots.map(slot => slot.tiles)).toEqual([[1], [2, 3], [4]])
    expect(seriesModel('geometry').omitted.map(gap => gap.between)).toEqual([[2, 3]])
    const assigned = assignSlot(project, 'geometry', '1', 'd')
    const edited = apply(project, { type: 'v3', value: { count: 4, slots: assigned } })
    expect(sourceSlots(edited, 'geometry')[1].frame?.id).toBe('d')
    expect(edited.frames).toHaveLength(4)
    expect(apply(edited, { type: 'template', id: 'clean', base: edited }).frames).toEqual(project.frames)
    expect(sourceSlots(newProject('soft-diagonal'), 'soft-diagonal')[0].tiles).toEqual([1, 2])
    expect(sourceSlots(newProject('red-ribbon'), 'red-ribbon').at(-1)?.tiles).toEqual([4])
    expect(seriesModel('panorama').exports.map(tile => tile.x)).toEqual([0, 1132, 2264, 3396])
    expect(seriesModel('panorama', 3).phones.filter(phone => phone.displayQuad)).toHaveLength(2)
  })

  it('восстанавливает отдельные настройки шаблонов и очищает ссылки на удалённые исходники', () => {
    const project = newProject('geometry')
    project.frames = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, sourceId: id, title: '' }))
    const geometry = { count: 5, palette: 'alternative' as const, colors: { heading: '#123456' },
      slots: { '1': 'e' }, texts: { '0': 'Геометрия\nна каждый день' } }
    project.series.v3 = geometry
    const panorama = apply(project, { type: 'template', id: 'panorama', base: project })
    const edited = apply(panorama, { type: 'v3', value: { count: 3, texts: { '0': 'Панорама' } } })
    const legacy = apply(edited, { type: 'template', id: 'clean', base: edited })
    const restored = apply(legacy, { type: 'template', id: 'geometry', base: legacy })
    expect(restored.series.v3).toEqual(geometry)
    expect(restored.series.v3ByTemplate?.panorama).toEqual(edited.series.v3)
    expect(restored.frames).toEqual(project.frames)
    const removed = apply(legacy, { type: 'remove', id: 'e' })
    const restoredAfterRemoval = apply(removed, { type: 'template', id: 'geometry', base: removed })
    expect(restoredAfterRemoval.series.v3).toEqual({ ...geometry, slots: {} })
    const five = seriesModel('geometry', 5)
    expect(five.omitted.map(gap => gap.between)).toEqual([[2, 3]])
    expect(five.exports.map(tile => tile.x)).toEqual([0, 1080, 2212, 3292, 4372])
  })
})
