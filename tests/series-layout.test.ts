import { describe, expect, it } from 'vitest'
import { apply, newProject, type Source } from '../src/model'
import { paletteState, presetColors, projectColors } from '../src/templates/templates'
import { seriesTemplateIds } from '../src/templates/template-registry'
import { assignSlot, decorLabels, paletteFor, resolveSeries, sourceSlots, seriesModel } from '../src/templates/series-layout'
import { recolorBackground, recolorDecor } from '../src/rendering/series-colors'
import { canExport, outputFrames, outputPlan } from '../src/templates/output-frames'
import { frameRenderKey } from '../src/rendering/frame-render-key'
import { ribbonPath } from '../src/templates/red-ribbon'

describe('композиции серии', () => {
  it('переносит текст между композициями и на кадр без исходника', () => {
    const original = newProject('geometry')
    original.frames = ['a', 'b', 'c'].map(id => ({ id, sourceId: id, title: '' }))
    const zone = resolveSeries(original, 'geometry').frames[3].texts.find(({ text }) => text.kind === 'headline')!
    original.series.v3 = { count: 4, texts: { [zone.index]: 'Финал' } }
    const next = apply(original, { type: 'template', id: 'gradient-collection', base: original })
    expect(next.series.v3?.texts?.[4]).toBe('Финал')
    const clean = apply(next, { type: 'template', id: 'clean', base: next })
    expect(clean.series.emptyFrames?.[3].title).toBe('Финал')
  })

  it.each(seriesTemplateIds)('%s переносит надписи по кадрам и ролям', id => {
    const original = newProject('offset')
    original.frames = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, sourceId: id, title: id, sideText: id + '!' }))
    const next = apply(original, { type: 'template', id, base: original })
    expect(next.series.v3?.count).toBe(5)
    resolveSeries(next, id).frames.forEach(({ texts }, position) => {
      for (const { index, text } of texts) {
        const frame = original.frames[position]
        expect(next.series.v3?.texts?.[index]).toBe(text.kind === 'subtitle' ? frame.sideText : frame.title)
      }
    })
  })

  it.each(['acid-accent', 'gradient-collection'] as const)('%s продолжает композицию до десятого кадра', id => {
    for (let count = 5; count <= 10; count++) {
      const project = newProject(id)
      project.series.v3 = { count }
      const { frames, slots } = resolveSeries(project, id)
      expect(slots.map(slot => slot.tiles)).toEqual(Array.from({ length: count - 1 }, (_, i) => [i + 2]))
      expect(frames.filter(frame => frame.slots[0]?.phone.displayQuad).map(frame => frame.tile.frame))
        .toEqual(id === 'gradient-collection' ? [count] : [])
      frames.forEach(({ tile, texts }, i) => {
        expect(tile.x).toBe(i * 1080)
        expect(texts.map(zone => zone.index)).toEqual(i ? [i + 1] : [0, 1])
      })
      expect(frames[1].texts[0].text.tone === 'dark').toBe(id === 'acid-accent')
    }
  })
  it('Световой след сохраняет непрерывный холст и текстовую паузу в сериях 3–10', () => {
    for (let count = 3; count <= 10; count++) {
      const project = newProject('neon-events')
      project.series.v3 = { count }
      const { frames } = resolveSeries(project, 'neon-events')
      frames.forEach(({ tile, slots, texts }, i) => {
        expect(tile.x).toBe(i * 1080)
        expect(slots).toHaveLength(i === 1 ? 0 : 1)
        expect(texts.map(({ text }) => text.kind)).toEqual(i === 1 ? ['headline', 'subtitle'] : ['headline'])
        if (i === 1) expect(texts[1].text.y + texts[1].text.height).toBeLessThan(270 * 4)
      })
    }
  })
  it('Амфитеатр сохраняет центральный экран и обе подписи в сериях 3–10', () => {
    for (let count = 3; count <= 10; count++) {
      const project = newProject('panorama')
      project.series.v3 = { count }
      const { frames, slots } = resolveSeries(project, 'panorama')
      const middle = Math.floor(count / 2)
      expect(slots[1].tiles).toEqual(count === 3 ? [2] : [middle, middle + 1])
      expect(frames.every(frame => frame.slots.length === 1)).toBe(true)
      const captions = frames.flatMap(frame => frame.texts.filter(zone => zone.text.kind === 'subtitle'))
      expect(captions.map(zone => zone.index)).toEqual([1, 3])
      const screen = slots[1].phone
      expect(captions[0].text.x + captions[0].text.width).toBeLessThan(screen.x)
      expect(captions[1].text.x).toBeGreaterThan(screen.x + screen.width)
    }
  })
  it('Конструктор сохраняет масштаб и сдвиг только у последнего телефона в сериях 3–10', () => {
    for (let count = 3; count <= 10; count++) {
      const { phones, exports: tiles, tags } = seriesModel('geometry', count)
      expect(phones).toHaveLength(count)
      expect(tags?.map(tag => tag.text)).toEqual(Array(count).fill('Пункт'))
      expect(phones.slice(0, -1).every(phone => phone.rotationDegrees === 0)).toBe(true)
      const last = phones.at(-1)!
      const tile = tiles.at(-1)!
      expect(last.width / tile.width).toBeCloseTo(1.25 * .75)
      expect((last.x - tile.x) / tile.width).toBeCloseTo(.09 + .08)
      expect(last.rotationDegrees).toBe(-7)
    }
  })
  it('Конструктор сохраняет назначения Геометрии и указывает недостающий финальный экран', () => {
    const project = newProject('geometry')
    project.frames = ['a', 'b', 'c'].map(id => ({ id, sourceId: id, title: '' }))
    project.series.v3 = { count: 4, slots: { 0: 'c', 1: 'a', 2: 'b' } }
    const sources = new Map(project.frames.map(frame => [frame.sourceId, { id: frame.sourceId } as Source]))
    const plan = outputPlan(project, sources)
    expect(plan.ready).toBe(false)
    expect(plan.missing.map(slot => slot.tiles)).toEqual([[4]])
    expect(plan.layout?.slots.map(slot => slot.frame?.id)).toEqual(['c', 'a', 'b', undefined])
  })

  it('Панорамный стол сохраняет старые назначения и сообщает о недостающем экране', () => {
    const project = newProject('soft-diagonal')
    project.frames = ['a', 'b', 'c'].map(id => ({ id, sourceId: id, title: '' }))
    project.series.v3 = { count: 4, slots: { 0: 'b', 1: 'a', 2: 'c' } }
    const layout = resolveSeries(project, 'soft-diagonal')
    expect(layout.slots.map(slot => slot.frame?.id)).toEqual(['b', 'a', 'c', undefined])
    expect(canExport(project)).toBe(false)
    project.frames.push({ id: 'd', sourceId: 'd', title: '' })
    expect(canExport(project)).toBe(true)
    for (let count = 3; count <= 10; count++) {
      project.series.v3.count = count
      const { frames, slots } = resolveSeries(project, 'soft-diagonal')
      expect(slots).toHaveLength(count)
      frames.forEach(({ slots, texts }, i) => {
        expect(slots.map(slot => slot.key)).toEqual([String(i)])
        expect(texts[0].text.align).toBe(i % 2 ? 'right' : 'left')
      })
    }
  })
  it('сохраняет плавность ленты, свободную зону заголовков и финальный телефон при длине 3–10', () => {
    for (let count = 3; count <= 10; count++) {
      const project = newProject('red-ribbon')
      project.series.v3 = { count }
      const { frames, slots } = resolveSeries(project, 'red-ribbon')
      const focus = Math.floor(count / 2)
      expect(frames.map(frame => frame.slots.length)).toEqual(frames.map((_, i) => i === focus ? 0 : 1))
      expect(frames[focus].texts.map(zone => zone.text.kind)).toEqual(['headline', 'subtitle'])
      expect(frames.at(-1)?.slots[0].phone.displayQuad).toHaveLength(4)
      expect(slots[count === 3 ? 1 : 2].tiles).toEqual([count])
      const bottom = Math.max(...frames.flatMap(frame => frame.texts.map(({ text }) => text.y + text.height)))
      const path = ribbonPath(count)
      for (const [i, segment] of path.entries()) {
        for (const [, y] of Object.values(segment)) expect((y - 20.5) * 4).toBeGreaterThan(bottom)
        if (!i) continue
        const prev = path[i - 1]
        expect(segment.start).toEqual(prev.end)
        for (const axis of [0, 1]) expect(segment.first[axis] - segment.start[axis])
          .toBeCloseTo(prev.end[axis] - prev.second[axis], 8)
      }
    }
  })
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
  it('проверяет короткий Конструктор по выходным кадрам и заполненности позиций', () => {
    const project = newProject('geometry')
    project.series.v3 = { count: 3 }
    project.frames = ['a', 'b', 'c'].map(id => ({ id, sourceId: id, title: '' }))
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
    expect(seriesModel(id).phones).toHaveLength(id === 'soft-diagonal' || id === 'geometry' ? 4 : 3)
  })

  it('сохраняет утверждённые стыки, назначения и лишние файлы', () => {
    const project = newProject('geometry')
    project.frames = ['a', 'b', 'c', 'd'].map(id => ({ id, sourceId: id, title: '' }))
    const slots = sourceSlots(project, 'geometry')
    expect(slots.map(slot => slot.tiles)).toEqual([[1], [2], [3], [4]])
    expect(seriesModel('geometry').omitted).toEqual([])
    const assigned = assignSlot(project, 'geometry', '1', 'd')
    const edited = apply(project, { type: 'v3', value: { count: 4, slots: assigned } })
    expect(sourceSlots(edited, 'geometry')[1].frame?.id).toBe('d')
    expect(edited.frames).toHaveLength(4)
    expect(apply(edited, { type: 'template', id: 'clean', base: edited }).frames).toEqual(project.frames)
    expect(sourceSlots(newProject('soft-diagonal'), 'soft-diagonal').map(slot => slot.tiles)).toEqual([[1], [2], [3], [4]])
    expect(sourceSlots(newProject('red-ribbon'), 'red-ribbon').at(-1)?.tiles).toEqual([4])
    expect(seriesModel('panorama').exports.map(tile => tile.x)).toEqual([0, 1080, 2160, 3240])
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
    expect(restored.frames[0].title).toBe('Панорама')
    expect(project.frames[0].title).toBe('')
    const removed = apply(legacy, { type: 'remove', id: 'e' })
    const restoredAfterRemoval = apply(removed, { type: 'template', id: 'geometry', base: removed })
    expect(restoredAfterRemoval.series.v3).toEqual({ ...geometry, slots: {} })
    const five = seriesModel('geometry', 5)
    expect(five.omitted).toEqual([])
    expect(five.exports.map(tile => tile.x)).toEqual([0, 1080, 2160, 3240, 4320])
  })
})
