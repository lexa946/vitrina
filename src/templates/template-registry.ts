export const v3TemplateIds = ['red-ribbon', 'soft-diagonal', 'geometry', 'gradient-collection', 'acid-accent', 'panorama', 'neon-events'] as const
export type V3TemplateId = typeof v3TemplateIds[number]
export const isV3Template = (id: string): id is V3TemplateId => v3TemplateIds.some(item => item === id)
export const templateIds = ['clean', 'offset', 'detail', 'frameless', 'title-bottom', ...v3TemplateIds] as const
export type TemplateId = typeof templateIds[number]
export const templateKey = (id: TemplateId) => `${id}@1`
export const isLegacyTemplate = (id: TemplateId) => id === 'clean' || id === 'offset' || id === 'detail'

type TemplateDefinition = { composition: 'frame' | 'series'; supportsAssignments: boolean; supportsPalette: boolean }
const cleanDefinition: TemplateDefinition = { composition: 'frame', supportsAssignments: false, supportsPalette: false }
const seriesDefinition: TemplateDefinition = { ...cleanDefinition, composition: 'series', supportsAssignments: true, supportsPalette: true }
export const templateDefinitions: Readonly<Record<TemplateId, TemplateDefinition>> = {
  clean: cleanDefinition,
  offset: { ...cleanDefinition }, detail: { ...cleanDefinition }, frameless: { ...cleanDefinition },
  'title-bottom': { ...cleanDefinition },
  'red-ribbon': { ...seriesDefinition }, 'soft-diagonal': { ...seriesDefinition }, geometry: { ...seriesDefinition },
  'gradient-collection': { ...seriesDefinition }, 'acid-accent': { ...seriesDefinition },
  panorama: { ...seriesDefinition }, 'neon-events': { ...seriesDefinition },
}
export const hasSourceAssignments = (id: TemplateId): id is V3TemplateId => templateDefinitions[id].supportsAssignments
export const isSeriesComposition = hasSourceAssignments
