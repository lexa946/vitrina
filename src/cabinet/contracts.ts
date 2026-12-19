import type { Project } from '../model'

export type Plan = { isAdmin?: boolean; isPro?: boolean }
export const hasPro = (account?: Plan) => Boolean(account?.isAdmin || account?.isPro)
export const projectLimit = (account?: Plan) => hasPro(account) ? 10 : 1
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
