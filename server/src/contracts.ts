import { z } from 'zod'
import { colorRoles, presetNames } from '../../src/templates/presets'
import { textStorageLimit, validText, hexColorPattern, maxAppNameLength, maxFrames, maxFrameTextLength, minFrames, rectWithinUnit, uniqueFrameIds, validAssignments, validPlacementKeys } from '../../src/project-invariants'
import { supportsSchemaV1, isSeriesComposition, templateIds, seriesTemplateIds } from '../../src/templates/template-registry'

export class CabinetError extends Error {
  constructor(readonly status: number, readonly code: string, readonly details?: Record<string, unknown>) {
    super(code)
  }
}

export const invalid = (code = 'InvalidProject'): never => { throw new CabinetError(422, code) }
export const notFound = (): never => { throw new CabinetError(404, 'NotFound') }
export const conflict = (code: string, details?: Record<string, unknown>): never => { throw new CabinetError(409, code, details) }
export const uuid = z.uuid()
export const idParams = z.strictObject({ id: uuid })
export const revision = z.number().int().positive().max(2147483647)
export const template = z.strictObject({ id: z.enum(templateIds), version: z.literal(1) })
const sized = (limit: number) => z.string().max(textStorageLimit(limit)).refine(value => validText(value, limit))
export const projectName = sized(120).refine(value => value.trim().length > 0).transform(value => value.trim())
const hex = z.string().regex(hexColorPattern)
const rect = z.strictObject({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().gt(0).max(1), height: z.number().gt(0).max(1),
})
const frame = z.strictObject({
  id: uuid, sourceId: uuid, title: sized(maxFrameTextLength), sideText: sized(maxFrameTextLength).optional(),
  detail: z.strictObject({ sourceId: uuid, rect }).optional(),
})
const paletteVariant = z.enum(Object.keys(presetNames) as (keyof typeof presetNames)[])
const paletteState = z.strictObject({
  dotGap: z.number().int().min(0).max(40).optional(),
  decorOpacity: z.number().int().min(0).max(100).optional(),
  selected: z.union([paletteVariant, z.literal('custom')]),
  custom: z.partialRecord(z.enum(colorRoles), hex).refine(colors =>
    Boolean(colors.backgroundStart && colors.backgroundEnd && colors.heading)).optional(),
}).refine(state => state.selected !== 'custom' || Boolean(state.custom))
const snapshotFields = {
  projectName, template,
  series: z.strictObject({
    palettes: z.partialRecord(z.enum(templateIds), paletteState).refine(items =>
      Object.entries(items).every(([id, state]) => (state.selected !== 'alternative' || isSeriesComposition(id)) &&
        (id === 'frameless' || (state.dotGap === undefined && state.decorOpacity === undefined)))).optional(),
    emptyFrames: z.record(z.string().regex(/^[0-9]$/), z.strictObject({
      title: sized(maxFrameTextLength), sideText: sized(maxFrameTextLength).optional(),
    })).optional(),
    frameCount: z.number().int().min(minFrames).max(maxFrames).optional(),
    appName: sized(maxAppNameLength),
    gradientOverride: z.strictObject({ first: hex, last: hex }).nullable(),
    textColor: hex.optional(),
    frameColors: z.partialRecord(z.enum(['appLabel', 'index', 'sideText', 'line']), hex).optional(),
    exportFormat: z.enum(['png', 'jpg']),
  }),
  thumbnailAssetId: uuid.nullable(),
}
const placement = z.strictObject({ zoom: z.number().min(1).max(3),
  offsetX: z.number().min(-1).max(1), offsetY: z.number().min(-1).max(1) })
const fit = z.strictObject({ sourceId: uuid, rect: rect.optional(),
  placements: z.record(z.string(), placement).optional() })
const v3Colors = z.partialRecord(z.enum(['backgroundStart', 'backgroundEnd', 'heading', 'secondaryHeading', 'appLabel', 'subtitle',
  'accent', 'secondaryAccent', 'violet', 'orange', 'yellow', 'blue', 'line', 'glow']), hex)
const v3Settings = z.strictObject({
  count: z.number().int().min(minFrames).max(maxFrames),
  palette: paletteVariant.optional(),
  colors: v3Colors.optional(),
  colorsByPalette: z.partialRecord(paletteVariant, v3Colors).optional(),
  slots: z.record(z.string().regex(/^[0-9]$/), uuid).optional(),
  texts: z.record(z.string().regex(/^(?:[0-9]|1[0-9])$/), sized(maxFrameTextLength)).optional(),
})
const snapshotV1 = z.strictObject({ ...snapshotFields, schemaVersion: z.literal(1), frames: z.array(frame).max(maxFrames) })
const snapshotV2 = z.strictObject({ ...snapshotFields, schemaVersion: z.literal(2),
  series: snapshotFields.series.extend({
    v3: v3Settings.optional(),
    v3ByTemplate: z.partialRecord(z.enum(seriesTemplateIds), v3Settings).optional(),
  }),
  frames: z.array(frame.extend({ fit: fit.optional() })).max(maxFrames) })
export const snapshot = z.discriminatedUnion('schemaVersion', [snapshotV1, snapshotV2]).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message })
  if (Object.keys(value.series.emptyFrames ?? {}).length + value.frames.length > maxFrames) fail('Too many frames')
  if (!uniqueFrameIds(value.frames)) fail('Duplicate frame IDs')
  if (Boolean(value.frames.length) !== Boolean(value.thumbnailAssetId)) fail('Thumbnail does not match frame count')
  if (value.schemaVersion === 1 && !supportsSchemaV1(value.template.id)) fail('Unsupported template for v1')
  if (value.schemaVersion === 2) {
    const { v3, v3ByTemplate } = value.series
    if ((v3 && !isSeriesComposition(value.template.id)) ||
      (isSeriesComposition(value.template.id) && v3ByTemplate?.[value.template.id])) fail('Invalid V3 layout')
    for (const layout of [...(v3 ? [v3] : []), ...Object.values(v3ByTemplate ?? {})]) {
      if (!validAssignments(layout.slots, value.frames)) fail('Invalid V3 layout')
    }
  }
  if (value.frames.some(item => item.detail &&
    ((value.schemaVersion === 1 && value.template.id !== 'detail') || item.detail.sourceId !== item.sourceId ||
      !rectWithinUnit(item.detail.rect)))) fail('Invalid crop')
  if (value.schemaVersion === 2 && value.frames.some(({ sourceId, fit }) => fit &&
    (fit.sourceId !== sourceId || (fit.rect && !rectWithinUnit(fit.rect)) ||
      !validPlacementKeys(fit.placements)))) fail('InvalidFit')
})
export const createProjectBody = z.strictObject({ projectName, template })
export const renameBody = z.strictObject({ projectName })
export const scopeKind = z.enum(['project', 'draft-import', 'project-fork'])
export const kind = z.enum(['source', 'thumbnail'])
export const uploadBody = z.strictObject({
  scopeKind, scopeId: uuid, kind,
  bytes: z.number().int().positive().max(12_000_000),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
})
export const exportBody = z.strictObject({ revision, renderRevision: revision })
export const draftImportBody = z.strictObject({ localDraftId: uuid, localRevision: revision })
export const forkBody = z.strictObject({ originalId: uuid, projectName })
export const fileParams = z.strictObject({ id: uuid, revision: z.string().regex(/^[1-9][0-9]{0,9}$/), assetId: uuid })
export const listQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(24),
  cursor: z.string().max(180).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
})

export type Snapshot = z.output<typeof snapshot>
export type Upload = z.output<typeof uploadBody>
export type Kind = z.output<typeof kind>

export function parseSnapshot(value: unknown): Snapshot {
  const parsed = snapshot.safeParse(value)
  if (parsed.success) return parsed.data
  const fitIssue = parsed.error.issues.some(issue => issue.message === 'InvalidFit' || issue.path.includes('fit'))
  return invalid(fitIssue ? 'InvalidFit' : 'InvalidProject')
}

export function parse<T>(schema: z.ZodType<T>, value: unknown, code?: string): T {
  const data = schema.safeParse(value)
  if (!data.success) return invalid(code)
  return data.data
}
