import { templateIds, templateKey } from './templates/template-registry'

const placementKeys = new Set(templateIds.map(templateKey))

export const uniqueFrameIds = (frames: readonly { id: string }[]) =>
  new Set(frames.map(frame => frame.id)).size === frames.length

export const validPlacementKeys = (placements: Record<string, unknown> | undefined) =>
  Object.keys(placements ?? {}).every(key => placementKeys.has(key))

export function validAssignments(slots: Record<string, string> | undefined, frames: readonly { id: string }[]) {
  const assigned = Object.values(slots ?? {})
  const frameIds = new Set(frames.map(frame => frame.id))
  return new Set(assigned).size === assigned.length && assigned.every(id => frameIds.has(id))
}
