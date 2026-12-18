import { frameOrder } from '../frame-order'
import { minFrames } from '../project-invariants'
import { outputCount } from '../project-query'
import type { Project } from '../project-types'
import { seriesModel, textZones } from './series-layout'
import { isSeriesComposition, type SeriesTemplateId } from './template-registry'

// Zone indices belong to a layout. Match visible frames and text roles instead.
function fields(id: SeriesTemplateId, count: number) {
  const model = seriesModel(id, count)
  return model.exports.map(tile => textZones(model, tile).map(({ index, text }) => ({
    index, key: text.kind === 'subtitle' ? 'sideText' as const : 'title' as const,
  })))
}

type Copy = { title?: string; sideText?: string }

export function transferTemplateText(from: Project, to: Project): Project {
  const source = from.template.id
  const target = to.template.id
  const count = outputCount(from)
  if (!count || (!isSeriesComposition(source) && !isSeriesComposition(target))) return to
  const rows: Copy[] = isSeriesComposition(source)
    ? fields(source, count).map(zones => {
        const row: Copy = {}
        for (const { index, key } of zones) row[key] = from.series.v3?.texts?.[index]
        return row
      })
    : frameOrder(from).slice(0, count)
  if (!rows.some(row => row.title || row.sideText)) return to

  if (isSeriesComposition(target)) {
    const settings = to.series.v3 ?? { count: Math.max(minFrames, count) }
    const texts = { ...settings.texts }
    fields(target, settings.count).forEach((zones, position) => {
      for (const { index, key } of zones) {
        const value = rows[position]?.[key]
        if (value && texts[index] === undefined) texts[index] = value
      }
    })
    return { ...to, series: { ...to.series, v3: { ...settings, texts } } }
  }

  const series = { ...to.series, frameCount: from.series.frameCount ?? Math.max(count, to.frames.length) }
  const blanks = { ...series.emptyFrames }
  const frames = frameOrder({ ...to, series }).map((frame, position) => {
    const row = rows[position]
    if (!row || position >= series.frameCount) return frame
    const title = frame.title || row.title || ''
    const sideText = frame.sideText ?? row.sideText
    if (title === frame.title && sideText === frame.sideText) return frame
    if (!frame.sourceId) blanks[position] = { title, sideText }
    return { ...frame, title, sideText }
  })
  if (Object.keys(blanks).length) series.emptyFrames = blanks
  return { ...to, series, frames: frames.filter(frame => frame.sourceId) }
}
