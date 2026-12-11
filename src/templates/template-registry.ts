export const seriesTemplateIds = ['red-ribbon', 'soft-diagonal', 'geometry', 'gradient-collection', 'acid-accent', 'panorama', 'neon-events'] as const
export type SeriesTemplateId = typeof seriesTemplateIds[number]
export const templateIds = ['clean', 'offset', 'detail', 'frameless', 'title-bottom', ...seriesTemplateIds] as const
export type TemplateId = typeof templateIds[number]
export const templateKey = (id: TemplateId) => `${id}@1`

export type TemplateDefinition = {
  composition: 'frame' | 'series'
  sideText: boolean
  cropCallout: boolean
  minimumSchemaVersion: 1 | 2
}
const cleanDefinition: TemplateDefinition = { composition: 'frame', sideText: false, cropCallout: false, minimumSchemaVersion: 1 }
const newerFrameDefinition: TemplateDefinition = { ...cleanDefinition, minimumSchemaVersion: 2 }
const seriesDefinition: TemplateDefinition = { ...newerFrameDefinition, composition: 'series' }
export const templateDefinitions: Readonly<Record<TemplateId, TemplateDefinition>> = {
  clean: cleanDefinition,
  offset: { ...cleanDefinition, sideText: true }, detail: { ...cleanDefinition, cropCallout: true }, frameless: { ...newerFrameDefinition },
  'title-bottom': { ...newerFrameDefinition },
  'red-ribbon': { ...seriesDefinition }, 'soft-diagonal': { ...seriesDefinition }, geometry: { ...seriesDefinition },
  'gradient-collection': { ...seriesDefinition }, 'acid-accent': { ...seriesDefinition },
  panorama: { ...seriesDefinition }, 'neon-events': { ...seriesDefinition },
}
export const supportsSchemaV1 = (id: string) =>
  Object.hasOwn(templateDefinitions, id) && templateDefinitions[id as TemplateId].minimumSchemaVersion === 1
export const isSeriesComposition = (id: string): id is SeriesTemplateId =>
  Object.hasOwn(templateDefinitions, id) && templateDefinitions[id as TemplateId].composition === 'series'
export const hasSourceAssignments = isSeriesComposition
