import { describe, expect, it } from 'vitest'
import { isSeriesComposition, templateDefinitions, templateIds } from '../src/templates/template-registry'

describe('общая база шаблонов', () => {
  it('определяет композицию и возможности каждого шаблона', () => {
    expect(Object.keys(templateDefinitions).sort()).toEqual([...templateIds].sort())
    for (const id of templateIds) {
      const definition = templateDefinitions[id]
      expect(definition.composition).toBe(isSeriesComposition(id) ? 'series' : 'frame')
    }
    expect(templateDefinitions.clean).toEqual({ composition: 'frame', sideText: false, cropCallout: false })
    expect(templateDefinitions.offset.sideText).toBe(true)
    expect(templateDefinitions.detail.cropCallout).toBe(true)
  })
})
