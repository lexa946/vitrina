import { templateIds, type TemplateId } from '../templates/template-registry'
import { canUseTemplate } from './contracts'

const key = 'skrinpak:pro-template'
type Choice = { id: TemplateId; owner?: string; expires: number; editing: boolean }

export function rememberTemplate(id: TemplateId, owner?: string, editing = false) {
  const choice: Choice = { id, owner, editing, expires: Date.now() + 2 * 3600000 }
  try { sessionStorage.setItem(key, JSON.stringify(choice)) } catch { /* Optional storage */ }
}

export function forgetTemplate() {
  try { sessionStorage.removeItem(key) } catch { /* Optional storage */ }
}

export function selectedTemplate(owner?: string): Choice | undefined {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return
    const choice: Choice = JSON.parse(raw)
    if (!templateIds.includes(choice.id) || canUseTemplate(choice.id) ||
        !Number.isFinite(choice.expires) || choice.expires <= Date.now() ||
        (choice.owner && owner && choice.owner !== owner)) { forgetTemplate(); return }
    if (choice.owner && !owner) return
    if (owner && !choice.owner) {
      choice.owner = owner
      sessionStorage.setItem(key, JSON.stringify(choice))
    }
    return choice
  } catch { forgetTemplate() }
}
