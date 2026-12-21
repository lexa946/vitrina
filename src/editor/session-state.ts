import type { Snapshot, Source } from '../model'
import type { Rejected } from './import-batch'
type Status = 'idle' | 'changed' | 'saving' | 'saved' | 'error'
export type State = {
  snapshot: Snapshot | null
  sources: ReadonlyMap<string, Source>
  rejected: Rejected[]
  available: boolean
  storageError: string
  notice: string
  busy: boolean
  importing: boolean
  status: Status
}
