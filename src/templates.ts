import layout from './templates.v1.json'
import type { Frame, Project, Rect, Series, Source, TemplateId } from './model'

const artwork = import.meta.glob<string>('../assets/templates/**/*.png', {
  eager: true, import: 'default', query: '?url',
})
const screens = import.meta.glob<string>('../assets/punkt-screens/*.png', {
  eager: true, import: 'default', query: '?url',
})
export const demoScreens = layout.demo.screens.map(path => screens[`../assets/${path.slice(3)}`])
export const demoTitles = layout.demo.headlines
export const demoName = layout.demo.app
export const templates = layout.templates
export const fonts = layout.fonts
export const artUrl = (path: string) => artwork[`../assets/templates/${path}`]
export const activeTemplates: TemplateId[] = ['clean']

export function templateFor(id: string) {
  const template = templates.find(item => item.id === id)
  if (!template) throw Error('TemplateUnavailable')
  return template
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

export function compose(
  ref: Project['template'], frame: Frame, source: Pick<Source, 'width' | 'height'>,
  series: Series, index: number, total: number,
) {
  if (ref.version !== 1 || !activeTemplates.includes(ref.id)) throw Error('TemplateUnavailable')
  const template = templateFor(ref.id)
  const { screen, title, header, art } = template
  return {
    gradient: { ...gradientStops(ref.id), ...series.gradientOverride },
    decoration: artUrl(art.decorations[index % art.decorations.length]),
    phoneFrame: artUrl(art.phoneFrame),
    box: screen, image: contain(screen, source.width, source.height),
    title: { ...title, text: frame.title, bottom: template.titleBottom },
    header: { ...header, appName: series.appName, index: `${two(index + 1)} / ${two(total)}` },
  }
}
