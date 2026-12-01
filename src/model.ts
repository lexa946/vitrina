import { validCrop } from './crop'

export type TemplateId = 'clean' | 'offset' | 'detail'
export type Format = 'png' | 'jpg'
export type Rect = { x: number; y: number; width: number; height: number }
export type Frame = {
  id: string
  sourceId: string
  title: string
  sideText?: string
  detail?: { sourceId: string; rect: Rect }
}
export type Series = {
  appName: string
  gradientOverride: { first: string; last: string } | null
  exportFormat: Format
}
export type Project = {
  schemaVersion: 1
  id: string
  template: { id: TemplateId; version: 1 }
  series: Series
  frames: Frame[]
}
export type Source = {
  id: string
  draftId: string
  blob: Blob
  name: string
  mime: 'image/png' | 'image/jpeg'
  byteLength: number
  rawWidth: number
  rawHeight: number
  width: number
  height: number
}
export type Snapshot = { project: Project; past: Project[]; future: Project[] }
export const minFrames = 3
export const maxFrames = 10
export const validCount = (count: number) => count >= minFrames && count <= maxFrames

export function newProject(id: TemplateId): Project {
  return {
    schemaVersion: 1, id: crypto.randomUUID(), template: { id, version: 1 },
    series: { appName: '', gradientOverride: null, exportFormat: 'png' }, frames: [],
  }
}

export type Command =
  | { type: 'add'; sources: Source[] }
  | { type: 'remove'; id: string }
  | { type: 'move'; id: string; to: number }
  | { type: 'replace'; id: string; source: Source }
  | { type: 'text'; id: string; field: 'title' | 'sideText'; value: string }
  | { type: 'crop'; id: string; source: Pick<Source, 'id' | 'width' | 'height'>; rect: Rect | null }
  | { type: 'appName'; value: string }
  | { type: 'gradient'; value: Series['gradientOverride'] }
  | { type: 'format'; value: Format }

export function apply(project: Project, command: Command): Project {
  if (command.type === 'add') {
    if (!command.sources.length) return project
    if (project.frames.length + command.sources.length > maxFrames) throw Error('SeriesFull')
    return {
      ...project,
      frames: [...project.frames, ...command.sources.map(source => ({
        id: source.id, sourceId: source.id, title: '',
      }))],
    }
  }
  if (command.type === 'appName' || command.type === 'format' || command.type === 'gradient') {
    const key = command.type === 'appName' ? 'appName'
      : command.type === 'format' ? 'exportFormat' : 'gradientOverride'
    if (JSON.stringify(project.series[key]) === JSON.stringify(command.value)) return project
    return { ...project, series: { ...project.series, [key]: command.value } }
  }
  const index = project.frames.findIndex(frame => frame.id === command.id)
  if (index < 0) throw Error('UnknownFrame')
  const frames = [...project.frames]
  const frame = frames[index]
  switch (command.type) {
    case 'remove':
      frames.splice(index, 1)
      break
    case 'move':
      if (command.to === index || command.to < 0 || command.to >= frames.length) return project
      frames.splice(index, 1)
      frames.splice(command.to, 0, frame)
      break
    case 'replace':
      frames[index] = { ...frame, sourceId: command.source.id, detail: undefined }
      break
    case 'text':
      if ((frame[command.field] ?? '') === command.value) return project
      frames[index] = { ...frame, [command.field]: command.value }
      break
    case 'crop': {
      const { source, rect } = command
      if (project.template.id !== 'detail' || source.id !== frame.sourceId) return project
      if (rect && !validCrop(rect, source)) throw Error('InvalidCrop')
      if (JSON.stringify(frame.detail?.rect ?? null) === JSON.stringify(rect)) return project
      frames[index] = { ...frame, detail: rect ? { sourceId: source.id, rect } : undefined }
      break
    }
  }
  return { ...project, frames }
}

export function references(projects: Project[]): Set<string> {
  return new Set(projects.flatMap(project => project.frames.map(frame => frame.sourceId)))
}

export function trimHistory(snapshot: Snapshot, sources: ReadonlyMap<string, Source>): Snapshot {
  const { project } = snapshot
  const past = [...snapshot.past]
  const future = [...snapshot.future]
  const live = references([project])
  const historyBytes = () => [...references([...past, ...future])].reduce(
    (total, id) => total + (live.has(id) ? 0 : sources.get(id)?.byteLength ?? 0), 0,
  )
  while (past.length + future.length > 20 || historyBytes() > 40_000_000) {
    if (past.length >= future.length) past.shift()
    else future.shift()
  }
  return { project, past, future }
}

export function undoRedo(snapshot: Snapshot, direction: 'past' | 'future'): Snapshot {
  const next = snapshot[direction].at(-1)
  if (!next) return snapshot
  const opposite = direction === 'past' ? 'future' : 'past'
  return {
    ...snapshot,
    project: { ...next, series: { ...next.series, exportFormat: snapshot.project.series.exportFormat } },
    [direction]: snapshot[direction].slice(0, -1),
    [opposite]: [...snapshot[opposite], snapshot.project],
  }
}
