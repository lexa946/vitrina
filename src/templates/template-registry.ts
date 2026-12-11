export const seriesTemplateIds = ['red-ribbon', 'soft-diagonal', 'geometry', 'gradient-collection', 'acid-accent', 'panorama', 'neon-events'] as const
export type SeriesTemplateId = typeof seriesTemplateIds[number]
export const templateIds = ['clean', 'offset', 'detail', 'frameless', 'title-bottom', ...seriesTemplateIds] as const
export type TemplateId = typeof templateIds[number]
export const templateKey = (id: TemplateId) => `${id}@1`
export const supportsSchemaV1 = (id: string) => id === 'clean' || id === 'offset' || id === 'detail'

export type TemplateDefinition = {
  composition: 'frame' | 'series'
  sideText: boolean
  cropCallout: boolean
}
const cleanDefinition: TemplateDefinition = { composition: 'frame', sideText: false, cropCallout: false }
const seriesDefinition: TemplateDefinition = { ...cleanDefinition, composition: 'series' }
export const templateDefinitions: Readonly<Record<TemplateId, TemplateDefinition>> = {
  clean: cleanDefinition,
  offset: { ...cleanDefinition, sideText: true }, detail: { ...cleanDefinition, cropCallout: true }, frameless: { ...cleanDefinition },
  'title-bottom': { ...cleanDefinition },
  'red-ribbon': { ...seriesDefinition }, 'soft-diagonal': { ...seriesDefinition }, geometry: { ...seriesDefinition },
  'gradient-collection': { ...seriesDefinition }, 'acid-accent': { ...seriesDefinition },
  panorama: { ...seriesDefinition }, 'neon-events': { ...seriesDefinition },
}
export const isSeriesComposition = (id: string): id is SeriesTemplateId =>
  Object.hasOwn(templateDefinitions, id) && templateDefinitions[id as TemplateId].composition === 'series'
export const hasSourceAssignments = isSeriesComposition
