import type { Project, Source, TemplateId } from '../model'
import { additionalDemoTitles, demoId, demoName, demoScreens, demoTitles } from './templates'
import { seriesTemplateIds } from './template-registry'
import { seriesModel } from './series-layout'

export const demoProject: Project = {
  schemaVersion: 1, id: demoId, template: { id: 'clean', version: 1 },
  series: { appName: demoName, exportFormat: 'png', gradientOverride: null },
  frames: demoTitles.map((title, index) => ({ id: `demo-${index}`, sourceId: `demo-${index}`, title })),
}
const existingProjects = {
  clean: demoProject,
  offset: { ...demoProject, template: { id: 'offset', version: 1 } },
  detail: { ...demoProject, template: { id: 'detail', version: 1 } },
  frameless: { ...demoProject, schemaVersion: 2, template: { id: 'frameless', version: 1 },
    frames: demoProject.frames.map((frame, i) => ({ ...frame, title: additionalDemoTitles[i] })) },
  'title-bottom': { ...demoProject, schemaVersion: 2, template: { id: 'title-bottom', version: 1 },
    frames: demoProject.frames.map((frame, i) => ({ ...frame, title: additionalDemoTitles[i] })) },
}
export const demoProjects = { ...existingProjects, ...Object.fromEntries(seriesTemplateIds.map(id => {
  const slots = Object.fromEntries(seriesModel(id).phones.map((phone, index) =>
    [String(index), `demo-${Number(phone.source.split('/').at(-1)?.slice(0, 2)) - 1}`]))
  const project: Project = { ...demoProject, schemaVersion: 2, template: { id, version: 1 },
    series: { ...demoProject.series, v3: { count: 4, slots } } }
  return [id, project]
})) } as Record<TemplateId, Project>
export const demoLabels = ['Сегодня', 'Календарь', 'Проекты', 'Фокус', 'Прогресс']
let loading: Promise<Map<string, Source>> | undefined
export function loadDemo() {
  loading ??= Promise.all(demoProject.frames.map(async ({ sourceId }, index): Promise<Source> => {
    const url = demoScreens[index]
    if (!url) throw Error('AssetUnavailable')
    const response = await fetch(url)
    if (!response.ok) throw Error('AssetUnavailable')
    const blob = await response.blob()
    return {
      id: sourceId, draftId: demoProject.id, blob, byteLength: blob.size,
      name: demoLabels[index], mime: 'image/png', rawWidth: 1080, rawHeight: 1920, width: 1080, height: 1920,
    }
  })).then(sources => new Map(sources.map(source => [source.id, source]))).catch(error => {
    loading = undefined
    throw error
  })
  return loading
}
