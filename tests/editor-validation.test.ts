import { describe, expect, it } from 'vitest'
import { apply, newProject, type Command } from '../src/model'
import { editSnapshot } from '../src/editor/workspace-edit'
import { decodeProject, encodeProject } from '../src/project-codec'

const project = {
  ...newProject('geometry'),
  frames: [{ id: 'a', sourceId: 'a', title: '' }],
}
const tooLong = 'я'.repeat(501)

describe('Проверка изменений до записи в историю', () => {
  const cases: [string, unknown][] = [
    ['имя приложения', { type: 'appName', value: 'я'.repeat(81) }],
    ['заголовок', { type: 'text', id: 'a', field: 'title', value: tooLong }],
    ['подпись', { type: 'text', id: 'a', field: 'sideText', value: tooLong }],
    ['поле кадра', { type: 'text', id: 'a', field: 'id', value: 'b' }],
    ['текст зоны', { type: 'v3Text', zone: 0, value: tooLong }],
    ['номер зоны', { type: 'v3Text', zone: 20, value: 'Текст' }],
    ['шаблон', { type: 'template', id: 'unknown', base: project }],
    ['формат', { type: 'format', value: 'bmp' }],
    ['палитра', { type: 'palette', value: { selected: 'unknown' } }],
    ['неполная палитра', { type: 'palette', value: { selected: 'custom', custom: {} } }],
    ['цвет', { type: 'v3', value: { count: 4, colors: { heading: '#abc' } } }],
    ['роль цвета', { type: 'v3', value: { count: 4, colors: { unknown: '#123456' } } }],
    ['исходник', { type: 'v3', value: { count: 4, slots: { 0: 'missing' } } }],
    ['повтор назначения', { type: 'v3', value: { count: 4, slots: { 0: 'a', 1: 'a' } } }],
    ['добавление с ошибкой назначения', { type: 'add', sources: [{ id: 'b' }], slots: { 1: 'missing' } }],
  ]
  it.each(cases)('отклоняет изменение: %s', (_, input) => {
    const command = input as Command
    expect(apply(project, command)).toBe(project)
    expect(editSnapshot({ project, past: [], future: [] }, new Map(), command)).toBeNull()
  })

  it('считает составные символы как один и сохраняет граничные значения', () => {
    const name = '👩‍💻'.repeat(80)
    const title = 'е́'.repeat(500)
    const named = apply(project, { type: 'appName', value: name })
    const edited = apply(named, { type: 'v3Text', zone: 0, value: title })
    expect(encodeProject(edited).series.appName).toBe(name)
    expect(edited.series.v3?.texts?.[0]).toBe(title)
    expect(apply(edited, { type: 'appName', value: name + 'а' })).toBe(edited)
  })

  it('проверяет сохранённые настройки неактивных шаблонов', () => {
    const v3ByTemplate = { panorama: { count: 4, texts: { 0: tooLong } } }
    const invalid = { ...project, series: { ...project.series, v3ByTemplate } }
    expect(() => decodeProject(invalid, project.id)).toThrow('BrokenReferences')
    expect(() => encodeProject(invalid)).toThrow('BrokenReferences')
  })
})
