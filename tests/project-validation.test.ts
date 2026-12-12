import { describe, expect, it } from 'vitest'
import { apply, newProject, type Source } from '../src/model'
import { decodeProject, encodeSnapshot } from '../src/project-codec'
import { hasProjectSources, validateProject } from '../src/project-validation'
import { outputPlan } from '../src/templates/output-frames'

const source = (id: string, draftId: string): Source => ({
  id, draftId, blob: new Blob(['x']), name: id, byteLength: 1, mime: 'image/png',
  rawWidth: 1080, rawHeight: 1920, width: 1080, height: 1920,
})

describe('saved project validation', () => {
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
