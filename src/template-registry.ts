export const templateIds = ['clean', 'offset', 'detail', 'frameless', 'title-bottom'] as const
export type TemplateId = typeof templateIds[number]
export const templateKey = (id: TemplateId) => `${id}@1`
export const isLegacyTemplate = (id: TemplateId) => id === 'clean' || id === 'offset' || id === 'detail'
