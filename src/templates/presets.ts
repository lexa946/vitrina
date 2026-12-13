export const colorRoles = ['backgroundStart', 'backgroundEnd', 'heading', 'secondaryHeading', 'appLabel', 'subtitle',
  'accent', 'secondaryAccent', 'violet', 'orange', 'yellow', 'blue', 'line', 'glow', 'index', 'sideText'] as const

export const presetNames = {
  primary: 'Основная', alternative: 'Альтернативная', ocean: 'Синий', forest: 'Зелёный',
  peach: 'Персиковый', lilac: 'Лиловый', night: 'Тёмный',
}

function colors(backgroundStart: string, backgroundEnd: string, heading: string, subtitle: string,
  accent: string, secondaryAccent: string, yellow: string, blue: string) {
  return { backgroundStart, backgroundEnd, heading, subtitle, accent, secondaryAccent,
    violet: accent, orange: secondaryAccent, yellow, blue, line: subtitle, glow: accent }
}

export const presets = {
  ocean: colors('#2547ED', '#10267C', '#FFFFFF', '#DAE8FF', '#67E8F9', '#FFAB90', '#FFE17C', '#93B9FF'),
  forest: colors('#215E50', '#10382F', '#F6FFF7', '#C7EDDC', '#A4EABE', '#FFAD84', '#F6DA85', '#76CED5'),
  peach: colors('#F79478', '#FFD6AD', '#411D25', '#622D32', '#933958', '#C24B2B', '#FFE686', '#365B7B'),
  lilac: colors('#8A63B7', '#49256F', '#FFFFFF', '#F4E7FF', '#F9A8D4', '#FFC59C', '#FFE594', '#A6DAFF'),
  night: colors('#172820', '#080E19', '#F5FAFF', '#C1D2DF', '#B6F56C', '#FF806B', '#FFCC65', '#63BCFF'),
}
