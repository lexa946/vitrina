import { paths, titles, templatePath } from './routes'
import { templateDefinitions, templateIds } from './templates/template-registry'
import first from '../assets/templates/manifests/templates.v1.json'
import extra from '../assets/templates/manifests/templates.v2.json'
import series from '../assets/templates/manifests/index-v3.json'

export const pages = new Map<string, { heading: string; description: string }>()
function add(path: string, heading: string, description: string) {
  pages.set(path, { heading, description })
}
add('/', 'Редактор скриншотов для RuStore', 'Оформите скриншоты приложения для RuStore прямо в браузере. Выберите шаблон, добавьте заголовки и скачайте готовую серию.')
add(paths.catalog, 'Шаблоны скриншотов для RuStore', 'Сравните варианты оформления скриншотов приложения с рамкой телефона, без рамки и с общим фоном для нескольких экранов.')
add(paths.pricing, 'Тарифы СкринПак и подписка PRO', 'Сравните возможности бесплатного тарифа и подписки PRO для создания и экспорта серий скриншотов.')
add(paths.requirements, 'Требования к скриншотам для RuStore', 'Как подготовить экраны Android-приложения для RuStore и проверить размеры и формат изображений перед публикацией.')
add(paths.help, 'Как оформить скриншоты в СкринПак', 'Помощь по выбору шаблона, загрузке экранов, редактированию подписей и экспорту готовой серии.')
add(paths.contacts, titles.contacts, 'Как связаться с поддержкой СкринПак по вопросам работы редактора и подписки PRO.')
add(paths.offer, titles.offer, 'Условия оформления и оплаты подписки PRO в сервисе СкринПак.')
add(paths.agreement, titles.agreement, 'Правила использования редактора СкринПак, права и обязанности пользователей сервиса.')
add(paths.privacy, titles.privacy, 'Как СкринПак обрабатывает и защищает персональные данные пользователей.')
const names = new Map([...first.templates, ...extra.templates, ...series.map(s => ({ id: s.id, name: s.title }))]
  .map(t => [t.id, t.name]))
for (const id of templateIds) {
  const name = names.get(id)
  if (!name) throw new Error(id)
  add(templatePath(id), 'Шаблон «' + name + '» для скриншотов RuStore',
    templateDefinitions[id].description + ' Пример оформления серии в шаблоне «' + name + '».')
}

export function metadata(path: string, origin: string, fallback = 'СкринПак') {
  const page = pages.get(path)
  const title = page ? page.heading + ' — СкринПак' : fallback
  const image = origin + '/skrinpak-card.jpg'
  const alt = 'СкринПак — редактор скриншотов для RuStore. Пример двух экранов приложения.'
  const tags: Record<string, string> = page ? {
    description: page.description, 'og:title': title, 'og:description': page.description,
    'og:type': 'website', 'og:url': origin + path, 'og:locale': 'ru_RU',
    'og:site_name': 'СкринПак', 'og:image': image,
    ...(image.startsWith('https://') ? { 'og:image:secure_url': image } : {}),
    'og:image:type': 'image/jpeg', 'og:image:width': '1200', 'og:image:height': '630',
    'og:image:alt': alt,
    'twitter:card': 'summary_large_image', 'twitter:title': title,
    'twitter:description': page.description, 'twitter:image': image, 'twitter:image:alt': alt,
  } : { robots: 'noindex' }
  return { title, tags, canonical: page ? origin + path : undefined }
}

export function updateHead(path: string, fallback: string) {
  const origin = document.documentElement.dataset.origin || location.origin
  const { title, tags, canonical } = metadata(path, origin, fallback)
  document.title = title
  document.head.querySelectorAll('link[rel="canonical"],meta[property^="og:"],meta[name^="twitter:"],meta[name="robots"],meta[name="description"]').forEach(node => node.remove())
  for (const [key, content] of Object.entries(tags)) {
    const meta = document.createElement('meta')
    meta.setAttribute(key.startsWith('og:') ? 'property' : 'name', key)
    meta.content = content
    document.head.append(meta)
  }
  if (canonical) {
    const link = document.createElement('link')
    link.rel = 'canonical'
    link.href = canonical
    document.head.append(link)
  }
}
