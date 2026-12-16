import type { Project } from '../model'

export const projectLimit = 10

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
