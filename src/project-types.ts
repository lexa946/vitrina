import type { SeriesTemplateId, TemplateId } from './templates/template-registry'

export type Format = 'png' | 'jpg'
export type Rect = { x: number; y: number; width: number; height: number }
export type Placement = { zoom: number; offsetX: number; offsetY: number }
export type MainFit = { sourceId: string; rect?: Rect; placements?: Record<string, Placement> }
export type Frame = {
  id: string
  sourceId: string
  title: string
  sideText?: string
  detail?: { sourceId: string; rect: Rect }
  fit?: MainFit
}
export type PaletteState = { selected: PaletteVariant | 'custom'; custom?: Record<string, string>
  dotGap?: number; decorOpacity?: number }
export const fanDefaults = { dotGap: 12, decorOpacity: 80 }
export type Series = {
  frameCount?: number
  emptyFrames?: Record<string, Pick<Frame, 'title' | 'sideText'>>
  palettes?: Partial<Record<TemplateId, PaletteState>>
  appName: string
  gradientOverride: { first: string; last: string } | null
  textColor?: string
  frameColors?: Partial<Record<'appLabel' | 'index' | 'sideText' | 'line', string>>
  exportFormat: Format
  v3?: SeriesCompositionSettings
  v3ByTemplate?: Partial<Record<SeriesTemplateId, SeriesCompositionSettings>>
}
export type SeriesCompositionSettings = {
  count: number
  palette?: PaletteVariant
  colors?: Record<string, string>
  colorsByPalette?: Partial<Record<PaletteVariant, Record<string, string>>>
  slots?: Record<string, string>
  texts?: Record<string, string>
}
export type PaletteVariant = keyof typeof import('./templates/presets').presetNames
export type Project = {
  schemaVersion: 1 | 2
  id: string
  template: { id: TemplateId; version: 1 }
  series: Series
  frames: Frame[]
}
export type Source = {
  id: string
  draftId: string
  blob: Blob
  name: string
  mime: 'image/png' | 'image/jpeg'
  byteLength: number
  sha256?: string
  rawWidth: number
  rawHeight: number
  width: number
  height: number
}
export type Snapshot = { project: Project; past: Project[]; future: Project[] }
