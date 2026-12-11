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
  description: string
}
const cleanDefinition: TemplateDefinition = { composition: 'frame', sideText: false, cropCallout: false, minimumSchemaVersion: 1,
  description: 'Крупный экран в центре и короткий заголовок над ним.' }
const newerFrameDefinition: TemplateDefinition = { ...cleanDefinition, minimumSchemaVersion: 2 }
const seriesDefinition: TemplateDefinition = { ...newerFrameDefinition, composition: 'series' }
export const templateDefinitions: Readonly<Record<TemplateId, TemplateDefinition>> = {
  clean: cleanDefinition,
  offset: { ...cleanDefinition, sideText: true, description: 'Экран смещён к краю, рядом — текстовый блок.' },
  detail: { ...cleanDefinition, cropCallout: true, description: 'Увеличенная деталь интерфейса выходит на передний план.' },
  frameless: { ...newerFrameDefinition, description: 'Крупный скриншот со скруглением и мягкой тенью.' },
  'title-bottom': { ...newerFrameDefinition, description: 'Скриншот сверху, заголовок на цветной плашке снизу.' },
  'red-ribbon': { ...seriesDefinition, description: 'Красная лента проходит через стыки, наклонённый телефон целиком виден в четвёртом кадре.' },
  'soft-diagonal': { ...seriesDefinition, description: 'Наклонённый телефон объединяет два первых кадра.' },
  geometry: { ...seriesDefinition, description: 'Общий телефон между вторым и третьим кадрами на геометрическом фоне.' },
  'gradient-collection': { ...seriesDefinition, description: 'Типографическая обложка, фронтальные экраны и телефон в перспективе.' },
  'acid-accent': { ...seriesDefinition, description: 'Контрастные фоны, общая волна и заголовки с Lora.' },
  panorama: { ...seriesDefinition, description: 'Три телефона на общем холсте с непрерывной композицией.' },
  'neon-events': { ...seriesDefinition, description: 'Тёмный градиент, мягкое свечение и крупные скриншоты.' },
}
export const supportsSchemaV1 = (id: string) =>
  Object.hasOwn(templateDefinitions, id) && templateDefinitions[id as TemplateId].minimumSchemaVersion === 1
export const isSeriesComposition = (id: string): id is SeriesTemplateId =>
  Object.hasOwn(templateDefinitions, id) && templateDefinitions[id as TemplateId].composition === 'series'
export const hasSourceAssignments = isSeriesComposition
