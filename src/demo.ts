import type { Project, Source } from './model'
import { demoName, demoScreens, demoTitles } from './templates'

export const demoProject: Project = {
  schemaVersion: 1, id: 'punkt', template: { id: 'clean', version: 1 },
  series: { appName: demoName, exportFormat: 'png', gradientOverride: null },
  frames: demoTitles.map((title, index) => ({ id: `demo-${index}`, sourceId: `demo-${index}`, title })),
}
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
