import type { SeriesCompositionSettings } from './project-types'

export function paletteOverrides(settings?: SeriesCompositionSettings) {
  const variant = settings?.palette ?? 'primary'
  return { ...settings?.colorsByPalette?.[variant], ...settings?.colors }
}

export function activeSeriesComposition(settings?: SeriesCompositionSettings) {
  if (!settings) return undefined
  const { colorsByPalette: _saved, colors: _legacy, ...active } = settings
  const colors = paletteOverrides(settings)
  return { ...active, ...(Object.keys(colors).length ? { colors } : {}) }
}

export function withoutSlotReference(settings: SeriesCompositionSettings, frameId: string): SeriesCompositionSettings {
  if (!Object.values(settings.slots ?? {}).includes(frameId)) return settings
  return { ...settings, slots: Object.fromEntries(Object.entries(settings.slots!).filter(([, id]) => id !== frameId)) }
}
