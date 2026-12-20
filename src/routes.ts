import { templateIds, type TemplateId } from './templates/template-registry'
import type { View } from './workspace-navigation'

export const paths = {
  admin: '/admin', home: '/', catalog: '/templates', pricing: '/pricing', projects: '/projects',
  account: '/account', 'new-project': '/projects/new', upload: '/upload',
  editor: '/editor', 'series-texts': '/editor/texts', preview: '/preview',
  help: '/help', contacts: '/contacts', requirements: '/requirements',
  offer: '/offer',
  agreement: '/agreement', privacy: '/privacy',
} satisfies Record<Exclude<View, 'template'>, string>

export const templatePath = (id: TemplateId) => `/templates/${id}`

export function route(path: string): { view: View; id?: TemplateId } | undefined {
  const id = templateIds.find(item => templatePath(item) === path)
  if (id) return { view: 'template', id }
  const view = (Object.keys(paths) as Array<keyof typeof paths>).find(key => paths[key] === path)
  if (view) return { view }
}

export const titles = {
  admin: 'Админка', home: '', catalog: 'Шаблоны серий', pricing: 'Тарифы', projects: 'Мои проекты',
  account: 'Настройки аккаунта', 'new-project': 'Новый проект', upload: 'Загрузка скриншотов',
  editor: 'Редактор', 'series-texts': 'Тексты серии', preview: 'Предпросмотр',
  help: 'Помощь', contacts: 'Контакты', requirements: 'Требования к скриншотам',
  offer: 'Публичная оферта на подписку PRO',
  agreement: 'Пользовательское соглашение', privacy: 'Политика конфиденциальности',
}
