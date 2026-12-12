import type { Project, Snapshot } from './project-types'
import { validateProject } from './project-validation'

export const currentProjectSchema = 2 as const

export function decodeProject(project: Project, id: string): Project {
  validateProject(project, id)
  return project.schemaVersion === currentProjectSchema ? project : { ...project, schemaVersion: currentProjectSchema }
}

export function encodeProject(project: Project): Project {
  validateProject(project, project.id)
  return project.schemaVersion === currentProjectSchema ? project : { ...project, schemaVersion: currentProjectSchema }
}

export function encodeSnapshot(snapshot: Snapshot): Snapshot {
  return { project: encodeProject(snapshot.project), past: snapshot.past.map(encodeProject),
    future: snapshot.future.map(encodeProject) }
}
