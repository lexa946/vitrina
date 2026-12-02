import { z } from 'zod'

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
export const template = z.strictObject({ id: z.enum(['clean', 'offset', 'detail']), version: z.literal(1) })
const graphemes = new Intl.Segmenter('ru', { granularity: 'grapheme' })
const sized = (limit: number) => z.string().max(limit * 16).refine(value =>
  [...graphemes.segment(value)].length <= limit)
export const projectName = sized(120).refine(value => value.trim().length > 0).transform(value => value.trim())
const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
const rect = z.strictObject({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().gt(0).max(1), height: z.number().gt(0).max(1),
})
const frame = z.strictObject({
  id: uuid, sourceId: uuid, title: sized(500), sideText: sized(500).optional(),
  detail: z.strictObject({ sourceId: uuid, rect }).optional(),
})
export const snapshot = z.strictObject({
  schemaVersion: z.literal(1), projectName, template,
  series: z.strictObject({
    appName: sized(80),
    gradientOverride: z.strictObject({ first: hex, last: hex }).nullable(),
    exportFormat: z.enum(['png', 'jpg']),
  }),
  frames: z.array(frame).max(10),
  thumbnailAssetId: uuid.nullable(),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message })
  if (new Set(value.frames.map(item => item.id)).size !== value.frames.length) fail('Duplicate frame IDs')
  if (Boolean(value.frames.length) !== Boolean(value.thumbnailAssetId)) fail('Thumbnail does not match frame count')
  if (value.frames.some(item => item.detail &&
    (value.template.id !== 'detail' || item.detail.sourceId !== item.sourceId ||
      item.detail.rect.x + item.detail.rect.width > 1 + 1e-8 ||
      item.detail.rect.y + item.detail.rect.height > 1 + 1e-8))) fail('Invalid crop')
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
})

export type Snapshot = z.output<typeof snapshot>
export type Upload = z.output<typeof uploadBody>
export type Kind = z.output<typeof kind>

export function parse<T>(schema: z.ZodType<T>, value: unknown, code?: string): T {
  const data = schema.safeParse(value)
  if (!data.success) return invalid(code)
  return data.data
}
