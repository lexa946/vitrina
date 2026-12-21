import type { Project } from '../model'

export type Plan = { isAdmin?: boolean; isPro?: boolean }
export const hasPro = (account?: Plan) => Boolean(account?.isAdmin || account?.isPro)
export const projectLimit = (account?: Plan) => hasPro(account) ? 10 : 1
export type ProjectAvailability = { atLimit?: boolean; projects: { locked?: boolean }[] }
export function reachedProjectLimit(list: ProjectAvailability, account: Plan) {
  // The server accounts for every page. Older responses only include cards.
  return list.atLimit ?? list.projects.filter(card => !card.locked).length >= projectLimit(account)
}
export const freeTemplates = ['clean', 'offset', 'detail']
export const canUseTemplate = (id: string, account?: Plan) =>
  hasPro(account) || freeTemplates.includes(id)

export type ProjectSnapshot = Pick<Project, 'schemaVersion' | 'template' | 'series' | 'frames'> & {
  projectName: string
  thumbnailAssetId: string | null
}

export type ProjectHead<TSnapshot extends ProjectSnapshot = ProjectSnapshot> = {
  projectId: string
  revision: number
  renderRevision: number
  updatedAt: string
  status: 'draft' | 'exported' | 'modified'
  snapshot: TSnapshot
}
