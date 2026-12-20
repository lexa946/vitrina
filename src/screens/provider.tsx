export const supportEmail = import.meta.env.VITE_SUPPORT_EMAIL?.trim() || 'help@skrinpak.ru'

export function Provider() {
  return <>Пожар Мария Викторовна, ИНН 525634569530, плательщик налога на профессиональный доход (самозанятая). Для обращений и претензий пишите на <a href={'mailto:' + supportEmail}>{supportEmail}</a>.</>
}
