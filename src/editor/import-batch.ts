import { apply, maxFrames, outputCount, type Command, type Project, type Source } from '../model'
import { isSeriesComposition } from '../templates/template-registry'
import { assignSlot, sourceSlots } from '../templates/series-layout'
import { work } from '../rendering/worker-client'

export type ImportTarget = { kind: 'add' } | { kind: 'replace'; frameId: string } |
  { kind: 'slot'; projectId: string; template: Project['template']['id']; count: number; key: string }
export type Rejected = { id: string; name: string; reason: string; target: ImportTarget }
export const addTarget: ImportTarget = { kind: 'add' }

export function importCapacity(project: Project, target: ImportTarget) {
  if (target.kind === 'replace') return 1
  const remaining = maxFrames - project.frames.length
  return target.kind === 'slot' ? Math.min(1, remaining) : remaining
}

export function completeImport(project: Project, target: ImportTarget, batch: { accepted: Source[]; rejected: Rejected[] }) {
  const { accepted, rejected } = batch
  if (!accepted.length) return { rejected }
  const add: Extract<Command, { type: 'add' }> = { type: 'add', sources: accepted }
  if (target.kind === 'add') return { rejected, command: add }
  if (target.kind === 'replace' && project.frames.some(frame => frame.id === target.frameId)) {
    return { rejected, command: { type: 'replace', id: target.frameId, source: accepted[0] } as const }
  }
  const id = project.template.id
  if (target.kind === 'slot' && project.id === target.projectId && id === target.template &&
    outputCount(project) === target.count && isSeriesComposition(id) &&
    sourceSlots(project, id).some(slot => slot.key === target.key && !slot.frame)) {
    return { rejected, command: { ...add, slots: assignSlot(apply(project, add), id, target.key, accepted[0].id) } }
  }
  return { rejected: [...rejected, {
    id: crypto.randomUUID(), name: accepted[0].name, target,
    reason: 'Позиция изменилась. Выберите актуальное назначение в настройках кадра.',
  }] }
}

export function remainingRejections(entries: Rejected[], target: ImportTarget, retryId?: string) {
  return entries.filter(item => item.id !== retryId && !(target.kind === 'replace' &&
    item.target.kind === 'replace' && item.target.frameId === target.frameId))
}

export async function prepareImport(
  files: File[], draftId: string, capacity: number, signal: AbortSignal,
  messageFor: (error: unknown) => string, target: ImportTarget = addTarget,
) {
  const accepted: Source[] = []
  const rejected: Rejected[] = []
  for (const file of files) {
    if (signal.aborted) return null
    try {
      if (accepted.length >= capacity) throw Error('SeriesFull')
      accepted.push(await work('import', { file, draftId }, signal, 2))
    } catch (error) {
      if (signal.aborted) return null
      rejected.push({ id: crypto.randomUUID(), name: file.name, reason: messageFor(error), target })
    }
  }
  return signal.aborted ? null : { accepted, rejected }
}

export async function prepareProjectImport(
  files: File[], project: Project, target: ImportTarget, signal: AbortSignal,
  messageFor: (error: unknown) => string, previous: Rejected[], retryId?: string,
  currentProject?: () => Project | undefined,
) {
  const kept = remainingRejections(previous, target, retryId)
  const batch = await prepareImport(files, project.id, importCapacity(project, target), signal, messageFor, target)
  const current = currentProject ? currentProject() : project
  if (!batch || signal.aborted || !current || current.id !== project.id) return null
  const result = completeImport(current, target, batch)
  return { ...result, rejected: [...kept, ...result.rejected] }
}
