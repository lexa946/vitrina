import { templateIds, templateKey } from './templates/template-registry'

export const minFrames = 3
export const maxFrames = 10
export const maxFrameTextLength = 500
export const validCount = (count: number) => Number.isInteger(count) && count >= minFrames && count <= maxFrames
export const maxAppNameLength = 80
export const textStorageLimit = (limit: number) => limit * 16
const graphemes = new Intl.Segmenter('ru', { granularity: 'grapheme' })
export function limitText(value: string, limit: number) {
  if (value.length <= limit) return value
  const maxUnits = textStorageLimit(limit)
  let count = 0
  for (const { index, segment } of graphemes.segment(value)) {
    if (++count > limit || index + segment.length > maxUnits) return value.slice(0, index)
  }
  return value
}

export function validText(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.length <= textStorageLimit(limit) && limitText(value, limit) === value
}

export const hexColorPattern = /^#[0-9a-f]{6}$/i
export const validHexColor = (value: string) => typeof value === 'string' && hexColorPattern.test(value)

export const rectWithinUnit = (rect: { x: number; y: number; width: number; height: number }) =>
  rect.x + rect.width <= 1 + 1e-8 && rect.y + rect.height <= 1 + 1e-8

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
