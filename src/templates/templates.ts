import layout from '../../assets/templates/manifests/templates.v1.json'
import additional from '../../assets/templates/manifests/templates.v2.json'
import type { Frame, Project, Rect, Series, Source } from '../model'
import { containsRect, defaultPlacement, fullRect } from '../project-geometry'
import { supportsSchemaV1, templateKey, isSeriesComposition, type TemplateId } from './template-registry'
import { validCrop } from '../editor/crop'
import { paletteFor, seriesCatalog, seriesTextColors } from './series-layout'
import { presets } from './presets'
import { paletteOverrides } from '../series-composition'
import type { PaletteState, PaletteVariant } from '../project-types'
import { fanDefaults } from '../project-types'

const artwork = import.meta.glob<string>(['../../assets/templates/{clean,offset,detail,frameless,title-bottom}/*.png',
  '../../assets/templates/*/{background,decor,frame,shadow}-*.png', '../../assets/templates/*/catalog.png', '../../assets/templates/*/catalog.svg'], {
  eager: true, import: 'default', query: '?url',
})
const screens = import.meta.glob<string>('../../assets/punkt-screens/*.png', {
  eager: true, import: 'default', query: '?url',
})
const fontUrls = import.meta.glob<string>('../../assets/fonts/v1/*.woff2', {
  eager: true, import: 'default', query: '?url',
})
export const demoScreens = layout.demo.screens.map(path => screens[`../../assets/${path.slice(6)}`])
export const demoTitles = layout.demo.headlines
export const demoName = layout.demo.app
export const demoId = 'punkt'
const frameTemplates = [...layout.templates.map(({ sceneVersion: _formatVersion, ...template }) => ({
  ...template, background: undefined as string | undefined, shadow: undefined as typeof additional.templates[number]['screen']['shadow'] | undefined,
  gradient: template.id === 'detail' ? { ...template.gradient, first: '#13112F', last: '#201C48' } : template.gradient,
  title: { ...template.title, minFontSize: undefined as number | undefined, maxLines: undefined as number | undefined, verticalAlign: 'top' },
})), ...additional.templates.map(input => {
  const { screen, title, meta, layers } = input
  const colors = input.cssGradient.match(/#[0-9A-F]{6}/g)!
  return {
    id: input.id, version: input.version, name: input.name,
    gradient: input.id === 'title-bottom' ? { angle: 180, first: '#FFDFB8', last: '#EB846A', end: 1 }
      : { angle: Number(input.cssGradient.match(/\d+/)![0]), first: colors[0], last: colors.at(-1)!, end: 1 },
    screen: { x: screen.x / 4, y: screen.y / 4, width: screen.width / 4, height: screen.height / 4,
      radius: screen.cornerRadius / 4, rotationDeg: 0 },
    shadow: screen.shadow,
    background: artwork[`../../assets/templates/${layers.background}`],
    art: { decorations: [`../../assets/templates/${layers.decor}`], phoneFrame: undefined, calloutSurface: undefined, calloutExample: undefined },
    title: { ...title, x: title.x / 4, y: title.y / 4, width: title.width / 4,
      fontSize: title.fontSize / 4, minFontSize: title.minFontSize / 4 },
    titleBottom: (title.y + title.height) / 4,
    header: { top: meta.y / 4, insetX: meta.x / 4, labelFontSize: meta.fontSize / 4, labelWeight: meta.brandWeight,
      indexFontSize: additional.fonts.indexSize / 4, labelColor: meta.color, indexColor: meta.indexColor },
    phoneGroupOpacity: 1, sideText: undefined, callout: undefined,
  }
})]
const seriesTemplates = seriesCatalog.map(item => {
  const colors = paletteFor(item.id)
  return { ...item, gradient: { angle: 90, first: colors.backgroundStart, last: colors.backgroundEnd, end: 1 },
    title: { color: colors.heading } }
})
const frameTemplatesById = new Map(frameTemplates.map(template => [template.id, template]))
export const templates = [...frameTemplates, ...seriesTemplates]
export const additionalDemoTitles = additional.demo.titles
export const editorV2Write = import.meta.env.VITE_EDITOR_V2_WRITE !== '0'
export const selectableTemplates = editorV2Write ? templates : templates.filter(template => supportsSchemaV1(template.id))
export const fonts = layout.fonts
export const typography = layout.typography
export const fontUrl = (font: keyof typeof fonts) => fontUrls[`../../${fonts[font].path}`]
export const artUrl = (path: string) => artwork[`../../assets/templates/${path}`]
export function seriesArtUrl(id: string, layer: string, frame: number) {
  const index = id === 'neon-events' && layer === 'background' ? 1 : frame
  return artwork[`../../assets/templates/${id}/${layer}-${two(index)}.png`]
}
export const seriesCatalogUrl = (id: string) => artwork[`../../assets/templates/${id}/catalog.png`] ?? artwork[`../../assets/templates/${id}/catalog.svg`]

const templatesById = new Map(templates.map(template => [template.id, template]))

export function templateFor(id: string) {
  const template = templatesById.get(id)
  if (!template) throw Error('TemplateUnavailable')
  return template
}

function frameColorDefaults(id: string, textColor?: string): Record<string, string> {
  const template = frameTemplatesById.get(id)
  if (!template) throw Error('TemplateUnavailable')
  return {
    appLabel: textColor ?? template.header.labelColor,
    index: textColor ?? template.header.indexColor,
    ...(template.sideText && { sideText: textColor ?? template.sideText.color, line: textColor ?? template.sideText.lineAboveColor }),
  }
}

const ribbonPanels: Record<PaletteVariant, string> = {
  primary: '#52203C', alternative: '#52203C', ocean: '#101D58', forest: '#092F2B',
  peach: '#FFEBDC', lilac: '#391C54', night: '#172D2A',
}

const detailCardColors: Record<PaletteVariant, string> = {
  primary: '#E6D5FD', alternative: '#E6D5FD',
  ocean: '#C9EEFF', forest: '#C6F3D9', peach: '#FFE2CD', lilac: '#EFDAFF', night: '#253D39',
}

export function presetColors(id: TemplateId, variant: PaletteVariant): Record<string, string> {
  if (isSeriesComposition(id)) {
    const palette = paletteFor(id, variant)
    const { appLabel, secondaryHeading } = seriesTextColors(palette, {})
    return { ...palette, appLabel, ...(id === 'acid-accent' && { secondaryHeading }) }
  }
  const template = templateFor(id)
  const preset = variant === 'primary' || variant === 'alternative' ? undefined : presets[variant]
  return {
    backgroundStart: preset?.backgroundStart ?? template.gradient.first,
    backgroundEnd: preset?.backgroundEnd ?? template.gradient.last,
    heading: preset?.heading ?? template.title.color,
    ...(id === 'clean' && { accent: preset?.accent ?? '#B0BFFF' }),
    ...(id === 'offset' && { accent: preset?.accent ?? '#A44332' }),
    ...(id === 'title-bottom' && { accent: preset?.accent ?? '#FFDFAC', secondaryAccent: ribbonPanels[variant] }),
    ...(id === 'frameless' && { accent: preset?.accent ?? '#40805B',
      secondaryAccent: variant === 'night' ? presets.night.blue : preset?.subtitle ?? '#458450' }),
    ...(id === 'detail' && { accent: preset?.accent ?? '#53EDDF', violet: preset?.blue ?? '#8758FF',
      secondaryAccent: detailCardColors[variant] }),
    ...frameColorDefaults(id, preset?.heading),
  }
}

export function paletteState(id: TemplateId, series: Series): PaletteState {
  const saved = series.palettes?.[id]
  if (saved) return saved
  if (isSeriesComposition(id)) {
    const selected = series.v3?.palette ?? 'primary'
    const overrides = paletteOverrides(series.v3)
    const active = Object.keys(overrides).length > 0
    const previous = Object.entries(series.v3?.colorsByPalette ?? {}).find(([, values]) => Object.keys(values).length)
    if (!active && !previous) return { selected }
    const base = presetColors(id, active ? selected : previous![0] as PaletteVariant)
    const changes = active ? overrides : previous![1]
    return { selected: active ? 'custom' : selected,
      custom: { ...base, ...changes, appLabel: changes.appLabel ?? changes.heading ?? base.heading } }
  }
  const { gradientOverride, textColor, frameColors } = series
  if (!gradientOverride && !textColor && !frameColors) return { selected: 'primary' }
  const base = presetColors(id, 'primary')
  const custom = { ...base, ...frameColorDefaults(id, textColor), ...frameColors,
    backgroundStart: gradientOverride?.first ?? base.backgroundStart,
    backgroundEnd: gradientOverride?.last ?? base.backgroundEnd, heading: textColor ?? base.heading }
  for (const variant of Object.keys(presets) as (keyof typeof presets)[]) {
    const colors = presetColors(id, variant)
    if (Object.entries(custom).every(([role, value]) => value === colors[role])) return { selected: variant }
  }
  return { selected: 'custom', custom }
}

export function projectColors(id: TemplateId, series: Series): Record<string, string> {
  const { selected, custom } = paletteState(id, series)
  return selected === 'custom' ? { ...presetColors(id, 'primary'), ...custom } : presetColors(id, selected)
}

export function gradientStops(id: string) {
  return templateFor(id).gradient
}

export const two = (n: number) => String(n).padStart(2, '0')

export function contain(box: Rect, width: number, height: number): Rect {
  const scale = Math.min(box.width / width, box.height / height)
  const w = width * scale
  const h = height * scale
  return { x: box.x + (box.width - w) / 2, y: box.y + (box.height - h) / 2, width: w, height: h }
}

export function phoneDisplay(phone: Rect & { safeAreaInset?: number; screenInset?: number }, source?: Pick<Source, 'width' | 'height'>) {
  const inset = phone.safeAreaInset ?? phone.screenInset ?? 16
  const area = { x: 0, y: 0, width: phone.width - 2 * inset, height: phone.height - 2 * inset }
  return source ? contain(area, source.width, source.height) : area
}

export function compose(
  ref: Project['template'], frame: Frame, source: Pick<Source, 'width' | 'height'>,
  series: Series, index: number, total: number, demo = false,
) {
  const template = frameTemplatesById.get(ref.id)
  if (!template || ref.version !== template.version) throw Error('TemplateUnavailable')
  const { screen: original, title, header, art, sideText, callout, shadow } = template
  const bounds = contain(original, source.width, source.height)
  if (ref.id === 'offset') {
    // Anchor the rotated top-left corner beside the caption, as in the original close-up.
    const angle = original.rotationDeg * Math.PI / 180
    const dx = (bounds.width - original.width) / 2
    const dy = (bounds.height - original.height) / 2
    bounds.x += dx * Math.cos(angle) - dy * Math.sin(angle)
    bounds.y += dx * Math.sin(angle) + dy * Math.cos(angle)
  }
  const screen = Math.max(original.width - bounds.width, original.height - bounds.height) < .001
    ? original : { ...original, ...bounds }
  const rotation = {
    degrees: screen.rotationDeg, x: screen.x + screen.width / 2, y: screen.y + screen.height / 2,
  }
  const demoText = demo ? callout?.demoContents[index] : undefined
  const crop = frame.detail?.sourceId === frame.sourceId && validCrop(frame.detail.rect, source) ? frame.detail.rect : null
  const fit = frame.fit?.sourceId === frame.sourceId ? frame.fit : undefined
  const rect = fit?.rect ?? fullRect
  const sourceRect = { x: rect.x * source.width, y: rect.y * source.height, width: rect.width * source.width, height: rect.height * source.height }
  const placement = fit?.placements?.[templateKey(ref.id)] ?? defaultPlacement
  const contained = contain(screen, sourceRect.width, sourceRect.height)
  const width = contained.width * placement.zoom
  const height = contained.height * placement.zoom
  const image = placement === defaultPlacement ? contained : {
    x: screen.x + (screen.width - width + placement.offsetX * Math.abs(screen.width - width)) / 2,
    y: screen.y + (screen.height - height + placement.offsetY * Math.abs(screen.height - height)) / 2, width, height,
  }
  const procedural = ['clean', 'detail', 'frameless', 'title-bottom'].includes(ref.id)
  const decor = procedural ? undefined : art.decorations[index % art.decorations.length]
  const settings = series.palettes?.frameless
  const colors = projectColors(ref.id, series)
  const first = colors.backgroundStart, last = colors.backgroundEnd
  return {
    colors,
    gradient: { ...template.gradient, first, last, angle: ref.id === 'clean' ? 180 : template.gradient.angle },
    fan: ref.id === 'frameless' ? { gap: settings?.dotGap ?? fanDefaults.dotGap,
      opacity: settings?.decorOpacity ?? fanDefaults.decorOpacity } : undefined,
    background: !procedural && first === template.gradient.first && last === template.gradient.last ? template.background : undefined,
    decoration: decor ? artwork[decor] ?? artUrl(decor) : undefined,
    box: screen, image, rotation, shadow, sourceRect: fit?.rect ? sourceRect : undefined,
    detailOutside: Boolean(callout && crop && fit?.rect && !containsRect(rect, crop)),
    deviceFrame: ref.id !== 'frameless',
    phoneOpacity: template.phoneGroupOpacity ?? 1,
    title: { ...title, text: frame.title, bottom: template.titleBottom },
    header: { ...header, appName: series.appName, index: `${two(index + 1)} / ${two(total)}` },
    sideText: sideText && {
      ...sideText, text: frame.sideText ?? (demo ? sideText.demo[index] : undefined) ?? '',
    },
    callout: callout ? {
      ...callout, crop, demoText, fill: colors.secondaryAccent,
    } : undefined,
  }
}
