import type { Rect } from '../model'

export type TextField = 'title' | 'sideText' | 'appName'

export type RenderWarning =
  | { code: 'TEXT_CLIPPED'; params: { field: TextField; zone?: number }; bounds?: Rect }
  | { code: 'MISSING_GLYPHS'; params: { field: TextField } }
  | { code: 'DETAIL_OUTSIDE_CROP'; params: Record<string, never> }

const fieldLabels: Record<TextField, string> = {
  title: 'Заголовок',
  sideText: 'Боковая подпись',
  appName: 'Имя приложения',
}

export function renderWarningMessage(warning: RenderWarning) {
  switch (warning.code) {
    case 'DETAIL_OUTSIDE_CROP': return 'Выноска выходит за основную обрезку и показывает фрагмент оригинала.'
    case 'MISSING_GLYPHS': return `${fieldLabels[warning.params.field]} содержит символы, которых нет в шрифте.`
    case 'TEXT_CLIPPED': {
      const { field } = warning.params
      return `${fieldLabels[field]} не помещается. Сократите ${field === 'sideText' ? 'её' : 'его'}.`
    }
  }
}
