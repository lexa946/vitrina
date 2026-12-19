import { useContext, type ReactNode } from 'react'
import { PlanContext } from '../cabinet/plan'
import { canUseTemplate, hasPro } from '../cabinet/contracts'
import { selectableTemplates } from './templates'

const basic = selectableTemplates.filter(item => canUseTemplate(item.id))
const premium = selectableTemplates.filter(item => !canUseTemplate(item.id))

export function TemplateLock() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <rect x="4" y="10" width="16" height="12" rx="3" />
    <path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2" />
  </svg>
}

export type TemplateItem = typeof selectableTemplates[number]

export function TemplateCollection({ children }: { children: (item: TemplateItem, locked: boolean) => ReactNode }) {
  const account = useContext(PlanContext)
  const pro = hasPro(account)
  return <>
    {basic.map(item => children(item, false))}
    {premium.length > 0 && <h2 className="pro-collection">
      {pro ? <>Коллекция <span>PRO</span></> : <><span><TemplateLock />PRO</span> Только с подпиской</>}
    </h2>}
    {premium.map(item => children(item, !pro))}
  </>
}
