import { apply, type Command, type Snapshot, type Source } from '../model'
import { compactSnapshot, recordEdit, sourcesAfterCommand, undoRedo } from '../project-history'
import { sameProjectValue } from '../project-equality'

export type EditGroup = { field: string; previous: Snapshot }
type Sources = ReadonlyMap<string, Source>

export function editSnapshot(snapshot: Snapshot, sources: Sources, command: Command, field?: string) {
  const project = apply(snapshot.project, command)
  if (project === snapshot.project) return null
  const nextSources = sourcesAfterCommand(sources, command)
  if (field) return { snapshot: { ...snapshot, project }, sources: nextSources }
  return compactSnapshot(command.type === 'format' ? { ...snapshot, project } : recordEdit(snapshot, project), nextSources)
}

export function finishGroup(snapshot: Snapshot, sources: Sources, { previous }: EditGroup) {
  const { project } = snapshot
  const before = { ...previous.project, series: { ...previous.project.series, exportFormat: project.series.exportFormat } }
  if (sameProjectValue(before, project)) return { snapshot: { ...previous, project }, sources }
  return compactSnapshot(recordEdit(previous, project), sources)
}

export function stepSnapshot(snapshot: Snapshot, sources: Sources, direction: 'past' | 'future') {
  const next = undoRedo(snapshot, direction)
  return next === snapshot ? null : compactSnapshot(next, sources)
}
