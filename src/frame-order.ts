import type { Frame, Project } from './project-types'
import { maxFrames } from './project-invariants'

type Layout = Pick<Project, 'frames' | 'series'>

// Only real sources belong to project.frames. Empty positions carry their own text.
export function frameOrder({ frames, series }: Layout): Frame[] {
  const count = series.frameCount ?? frames.length
  const blanks = series.emptyFrames ?? {}
  const length = Math.max(count, frames.length + Object.keys(blanks).length,
    ...Object.keys(blanks).map(key => Number(key) + 1))
  let next = 0
  return Array.from({ length: Math.min(length, maxFrames) }, (_, index) => {
    const text = blanks[index]
    if (!text && next < frames.length) return frames[next++]
    return { id: `empty-${index}`, sourceId: '', title: text?.title ?? '', sideText: text?.sideText }
  })
}

function saveOrder(project: Project, order: Frame[]): Project {
  const emptyFrames: Record<string, Pick<Frame, 'title' | 'sideText'>> = {}
  order.forEach(({ sourceId, title, sideText }, index) => {
    if (!sourceId) emptyFrames[index] = { title, sideText }
  })
  const series = { ...project.series }
  if (Object.keys(emptyFrames).length) series.emptyFrames = emptyFrames
  else delete series.emptyFrames
  return { ...project, series, frames: order.filter(frame => frame.sourceId) }
}

export function assignFrame(project: Project, id: string, to: number) {
  const order = frameOrder(project)
  const from = order.findIndex(frame => frame.id === id && frame.sourceId)
  if (from < 0 || !Number.isInteger(to) || !order[to] || from === to) return project
  const source = order[from]
  const target = order[to]
  if (target.sourceId) {
    order.splice(from, 1)
    order.splice(to, 0, source)
  } else {
    order[to] = { ...source, title: target.title, sideText: target.sideText }
    order[from] = { ...target, title: source.title, sideText: source.sideText }
  }
  return saveOrder(project, order)
}

export function addFrames(project: Project, added: Frame[]) {
  if (!project.series.emptyFrames) return { ...project, frames: [...project.frames, ...added] }
  const order = frameOrder(project)
  for (const frame of added) {
    const index = order.findIndex(item => !item.sourceId)
    if (index < 0) order.push(frame)
    else order[index] = { ...frame, title: order[index].title, sideText: order[index].sideText }
  }
  return saveOrder(project, order)
}
