import { describe, expect, it } from 'vitest'
import { apply, newProject, type Source } from '../src/model'
import { decodeProject, encodeSnapshot } from '../src/project-codec'
import { hasProjectSources, validateProject } from '../src/project-validation'
import { canExport, outputPlan } from '../src/templates/output-frames'

const source = (id: string, draftId: string): Source => ({
  id, draftId, blob: new Blob(['x']), name: id, byteLength: 1, mime: 'image/png',
  rawWidth: 1080, rawHeight: 1920, width: 1080, height: 1920,
})

describe('saved project validation', () => {
  it('preserves fan settings across palette changes and validates their bounds', () => {
    const project = apply(newProject('frameless'), { type: 'palette',
      value: { selected: 'primary', dotGap: 0, decorOpacity: 41 } })
    const value = { ...project.series.palettes!.frameless!, selected: 'forest' as const }
    const changed = apply(project, { type: 'palette', value })
    expect(decodeProject(changed, changed.id).series.palettes?.frameless).toEqual(value)
    for (const invalid of [{ dotGap: 41 }, { decorOpacity: -1 }, { decorOpacity: 1.5 }]) {
      const bad = apply(changed, { type: 'palette', value: { ...value, ...invalid } })
      expect(bad).toBe(changed)
    }
  })

  it('accepts existing schema 1 and 2 projects', () => {
    for (const template of ['clean', 'frameless'] as const) {
      const project = newProject(template)
      expect(() => validateProject(project, project.id)).not.toThrow()
    }
  })

  it('reads historical projects and writes the current schema without changing their content', () => {
    const old = newProject('clean')
    const project = { ...old, series: { ...old.series, appName: 'Пункт' } }
    const decoded = decodeProject(project, project.id)
    expect(decoded).toEqual({ ...project, schemaVersion: 2 })
    const encoded = encodeSnapshot({ project, past: [project], future: [] })
    expect(encoded.project.schemaVersion).toBe(2)
    expect(encoded.past[0]).toEqual(decoded)
    expect(encoded.project.series).toEqual(project.series)
  })

  it('rejects unsupported schema and broken project references', () => {
    const project = newProject('clean')
    expect(() => validateProject({ ...project, schemaVersion: 2, template: { id: 'unknown', version: 1 } } as never, project.id))
      .toThrow('UnsupportedVersion')
    expect(() => validateProject({ ...project, id: 'other' }, project.id)).toThrow('BrokenReferences')
    expect(() => validateProject({ ...project, template: { id: 'frameless', version: 1 } }, project.id))
      .toThrow('UnsupportedVersion')
  })

  it('keeps unused sources when changing the output length and blocks incomplete exports', () => {
    const initial = newProject('detail')
    const files = ['a', 'b', 'c', 'd'].map(id => source(id, initial.id))
    const sources = new Map(files.map(file => [file.id, file]))
    const full = apply(initial, { type: 'add', sources: files })
    for (const value of [2, 4.5, 11]) expect(apply(full, { type: 'frameCount', value })).toBe(full)
    const short = apply(full, { type: 'frameCount', value: 3 })
    const saved = encodeSnapshot({ project: short, past: [], future: [] })
    const restored = decodeProject(saved.project, initial.id)
    expect(outputPlan(restored, sources).targets).toHaveLength(3)
    expect(restored.frames).toEqual(full.frames)
    expect(canExport(restored, sources)).toBe(true)
    const longer = apply(restored, { type: 'frameCount', value: 5 })
    expect(canExport(longer, sources)).toBe(false)
    const fifth = source('e', initial.id)
    sources.set(fifth.id, fifth)
    const complete = apply(longer, { type: 'add', sources: [fifth] })
    expect(outputPlan(complete, sources).targets).toHaveLength(5)
    expect(canExport(complete, sources)).toBe(true)
  })

  it.each(['clean', 'detail', 'offset', 'frameless', 'title-bottom'] as const)(
    '%s renders empty positions, preserves text on assignment and fills the gap on upload', template => {
      const blank = newProject(template)
      const files = ['a', 'b', 'c'].map(id => source(id, blank.id))
      const sources = new Map(files.map(file => [file.id, file]))
      const full = apply(blank, { type: 'add', sources: files })
      const longer = apply(full, { type: 'frameCount', value: 4 })
      const targets = outputPlan(longer, sources).targets
      expect(targets).toHaveLength(4)
      expect(targets[3].source).toBeUndefined()
      const named = apply(longer, { type: 'text', id: targets[3].frame.id, field: 'title', value: 'Fourth' })
      const assigned = apply(named, { type: 'assignFrame', id: 'a', to: 3 })
      const saved = encodeSnapshot({ project: assigned, past: [], future: [] })
      const restored = decodeProject(saved.project, blank.id)
      const plan = outputPlan(restored, sources)
      expect(plan.targets.map(target => target.source?.id)).toEqual([undefined, 'b', 'c', 'a'])
      expect(plan.targets[3].frame.title).toBe('Fourth')
      expect(plan.ready).toBe(false)
      const extra = source('d', blank.id)
      sources.set(extra.id, extra)
      const updated = apply(restored, { type: 'add', sources: [extra] })
      expect(outputPlan(updated, sources).targets.map(target => target.source?.id)).toEqual(['d', 'b', 'c', 'a'])
      expect(canExport(updated, sources)).toBe(true)
    })

  it('requires source blobs and valid frame crops', () => {
    const empty = newProject('clean')
    const original = source('a', empty.id)
    const project = apply(empty, { type: 'add', sources: [original] })
    const sources = new Map([['a', original]])
    expect(hasProjectSources([project], sources)).toBe(true)
    expect(hasProjectSources([project], new Map())).toBe(false)
    expect(hasProjectSources([project], new Map([['a', { ...original, byteLength: 2 }]]))).toBe(false)

    const invalid = { ...project, frames: [{ ...project.frames[0], detail: {
      sourceId: 'a', rect: { x: 0, y: 0, width: 0, height: 0 },
    } }] }
    expect(hasProjectSources([invalid], sources)).toBe(false)
  })

  it('updates the output plan when a source is replaced', () => {
    const empty = newProject('clean')
    const original = source('a', empty.id)
    const project = apply(empty, { type: 'add', sources: [original] })
    const first = outputPlan(project, new Map([['a', original]]))
    const replacement = { ...original, name: 'replacement.png' }
    const second = outputPlan(project, new Map([['a', replacement]]))
    expect(first.targets[0].source?.name).toBe(original.name)
    expect(second.targets[0].source?.name).toBe('replacement.png')
  })
})
