import type { Command } from './project-command'
import type { Project, Snapshot, Source } from './project-types'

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

export function compactSnapshot(snapshot: Snapshot, sources: ReadonlyMap<string, Source>) {
  const next = trimHistory(snapshot, sources)
  const live = references([next.project, ...next.past, ...next.future])
  return { snapshot: next, sources: new Map([...sources].filter(([id]) => live.has(id))) }
}

export function recordEdit(before: Snapshot, project: Project): Snapshot {
  return { project, past: [...before.past, before.project], future: [] }
}

export function sourcesAfterCommand(sources: ReadonlyMap<string, Source>, command: Command) {
  const next = new Map(sources)
  if (command.type === 'add') for (const source of command.sources) next.set(source.id, source)
  if (command.type === 'replace' || command.type === 'replaceFit') next.set(command.source.id, command.source)
  return next
}

export function undoRedo(snapshot: Snapshot, direction: 'past' | 'future'): Snapshot {
  const next = snapshot[direction].at(-1)
  if (!next) return snapshot
  const opposite = direction === 'past' ? 'future' : 'past'
  return {
    ...snapshot,
    project: { ...next, schemaVersion: snapshot.project.schemaVersion, series: { ...next.series, exportFormat: snapshot.project.series.exportFormat } },
    [direction]: snapshot[direction].slice(0, -1),
    [opposite]: [...snapshot[opposite], snapshot.project],
  }
}
