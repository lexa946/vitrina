import type { Format, PaletteVariant, Placement, Project, Rect, Series, SeriesCompositionSettings, Source } from './project-types'
import type { TemplateId } from './templates/template-registry'

export type Command =
  | { type: 'add'; sources: Source[]; slots?: Record<string, string> }
  | { type: 'remove'; id: string }
  | { type: 'move'; id: string; to: number }
  | { type: 'replace'; id: string; source: Source }
  | { type: 'replaceFit'; id: string; source: Source; template: TemplateId;
      value: { rect: Rect; placement: Placement } | null }
  | { type: 'text'; id: string; field: 'title' | 'sideText'; value: string }
  | { type: 'v3Text'; zone: number; value: string }
  | { type: 'v3Palette'; value: PaletteVariant }
  | { type: 'v3Color'; role: string; value: string | null }
  | { type: 'crop'; id: string; source: Pick<Source, 'id' | 'width' | 'height'>; rect: Rect | null }
  | { type: 'appName'; value: string }
  | { type: 'gradient'; value: Series['gradientOverride'] }
  | { type: 'template'; id: TemplateId; base: Project }
  | { type: 'fit'; id: string; source: Pick<Source, 'id' | 'width' | 'height'>; template: TemplateId;
      value: { rect: Rect; placement: Placement } | null }
  | { type: 'textColor'; value: string | null }
  | { type: 'v3'; value: SeriesCompositionSettings }
  | { type: 'format'; value: Format }
