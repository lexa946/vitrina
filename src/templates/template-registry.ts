export const v3TemplateIds = ['red-ribbon', 'soft-diagonal', 'geometry', 'gradient-collection', 'acid-accent', 'panorama', 'neon-events'] as const
export type V3TemplateId = typeof v3TemplateIds[number]
export const isV3Template = (id: string): id is V3TemplateId => v3TemplateIds.some(item => item === id)
export const templateIds = ['clean', 'offset', 'detail', 'frameless', 'title-bottom', ...v3TemplateIds] as const
export type TemplateId = typeof templateIds[number]
export const templateKey = (id: TemplateId) => `${id}@1`
export const isLegacyTemplate = (id: TemplateId) => id === 'clean' || id === 'offset' || id === 'detail'
