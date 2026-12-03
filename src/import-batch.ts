import type { Source } from './model'
import { work } from './worker-client'

export async function prepareImport(
  files: File[], draftId: string, capacity: number, signal: AbortSignal,
  messageFor: (error: unknown) => string, frameId?: string,
) {
  const accepted: Source[] = []
  const rejected: { id: string; name: string; reason: string; frameId?: string }[] = []
  for (const file of files) {
    if (signal.aborted) return null
    try {
      if (accepted.length >= capacity) throw Error('SeriesFull')
      accepted.push(await work('import', { file, draftId }, signal, 2))
    } catch (error) {
      if (signal.aborted) return null
      rejected.push({ id: crypto.randomUUID(), name: file.name, reason: messageFor(error), frameId })
    }
  }
  return signal.aborted ? null : { accepted, rejected }
}
