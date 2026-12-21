import { randomUUID } from 'node:crypto'
import type { Session } from './auth'
import { canUseTemplate, projectLimit, type ProjectHead } from '../../src/cabinet/contracts'
import type { Pool, PoolClient } from 'pg'
import { validCrop } from '../../src/editor/crop'
import { frameComposition, outputCount, thumbnailComposition, type Frame, type Series } from '../../src/model'
import { validFitRect } from '../../src/project-geometry'
import { activeSeriesComposition } from '../../src/series-composition'
import { canExport } from '../../src/export/series-readiness'
import { supportsSchemaV1 } from '../../src/templates/template-registry'
import { CabinetError, conflict, invalid, notFound, uuid, type Kind, type Snapshot } from './contracts'
import { freeProject } from './project-access'
import { canonical } from './operations'

type Db = Pool | PoolClient
export type Head = ProjectHead<Snapshot>
type ProjectRow = {
  id: string; head_revision: number; render_revision: number; snapshot: Snapshot; updated_at: Date;
  last_exported_render_revision: number | null; pending_delete: string | null; page_stamp: string
}
type File = {
  id: string; kind: Kind; mime: 'image/png' | 'image/jpeg'; bytes: number; raw_width: number; raw_height: number;
  width: number; height: number; object_key: string; sha256: string
}
type Scope = { kind: 'project' | 'draft-import' | 'project-fork'; id: string }

const fileUrl = (id: string, revision: number, asset: string) =>
  `/api/v1/projects/${id}/revisions/${revision}/files/${asset}`
const projectQuery = `
  SELECT p.id,p.head_revision,p.last_exported_render_revision,p.updated_at,p.pending_delete,r.render_revision,r.snapshot,
    to_char(p.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS page_stamp
  FROM cabinet_projects p JOIN cabinet_revisions r ON r.project_id=p.id AND r.revision=p.head_revision
  WHERE p.owner_id=$1 AND p.deleted_at IS NULL`

function mapHead(row: ProjectRow): Head {
  return {
    projectId: row.id, revision: row.head_revision, renderRevision: row.render_revision,
    updatedAt: row.updated_at.toISOString(), snapshot: row.snapshot,
    status: row.last_exported_render_revision === null ? 'draft' :
      row.last_exported_render_revision === row.render_revision ? 'exported' : 'modified',
  }
}

export async function projectRow(db: Db, owner: string, id: string, lock = false): Promise<ProjectRow> {
  const { rows: [row] } = await db.query<ProjectRow>(projectQuery + ' AND p.id=$2' +
    (lock ? ' FOR UPDATE OF p' : ''), [owner, id])
  return row ?? notFound()
}

export function matchHead(row: ProjectRow, expected: number) {
  if (row.pending_delete) return conflict('DeletionPending')
  if (row.head_revision !== expected) {
    throw new CabinetError(412, 'RevisionConflict', {
      revision: row.head_revision, renderRevision: row.render_revision, updatedAt: row.updated_at.toISOString(),
    })
  }
}

function decodeCursor(cursor: string, order: 'asc' | 'desc'): [string, string] {
  try {
    const [stamp, id, direction = 'desc', ...extra] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (direction !== order || extra.length || typeof stamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(stamp) ||
      !Number.isFinite(Date.parse(stamp)) || !uuid.safeParse(id).success) throw Error()
    return [stamp, id]
  } catch { return invalid('InvalidCursor') }
}

export async function listProjects(db: Db, auth: Session, limit: number, cursor?: string, order: 'asc' | 'desc' = 'desc') {
  const owner = auth.accountId
  const available = await freeProject(db, auth)
  const [stamp, after] = cursor ? decodeCursor(cursor, order) : [null, null]
  const direction = order === 'asc' ? 'ASC' : 'DESC'
  const comparison = order === 'asc' ? '>' : '<'
  const { rows } = await db.query<ProjectRow>(projectQuery + `
    AND ($2::timestamptz IS NULL OR (p.updated_at,p.id) ${comparison} ($2::timestamptz,$3::uuid))
    ORDER BY p.updated_at ${direction},p.id ${direction} LIMIT $4`, [owner, stamp, after, limit + 1])
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return {
    atLimit: available === undefined
      ? (cursor || limit < projectLimit(auth)
        ? Number((await db.query('SELECT count(*) FROM cabinet_projects WHERE owner_id=$1 AND deleted_at IS NULL', [owner])).rows[0].count)
        : rows.length) >= projectLimit(auth)
      : available !== null,
    projects: page.map(row => {
      const { projectId, revision, renderRevision, updatedAt, status, snapshot } = mapHead(row)
      const locked = available !== undefined && available !== projectId
      return { locked, projectId, revision, renderRevision, updatedAt, status, projectName: snapshot.projectName,
        template: snapshot.template, frameCount: snapshot.frames.length ? outputCount(snapshot) : 0, deletionPending: Boolean(row.pending_delete),
        thumbnailUrl: !locked && snapshot.thumbnailAssetId ? fileUrl(projectId, revision, snapshot.thumbnailAssetId) : null }
    }),
    nextCursor: last && rows.length > limit ? Buffer.from(JSON.stringify(
      order === 'asc' ? [last.page_stamp, last.id, order] : [last.page_stamp, last.id],
    )).toString('base64url') : null,
  }
}

const filesQuery = `
 SELECT a.id,a.kind,a.mime,a.raw_width,a.raw_height,a.width,a.height,u.bytes,u.sha256,t.object_key
 FROM cabinet_revision_assets ra
 JOIN cabinet_projects p ON p.id=ra.project_id
 JOIN cabinet_assets a ON a.id=ra.asset_id
 JOIN cabinet_upload_intents u ON u.id=a.id
 JOIN cabinet_upload_attempts t ON t.id=a.attempt_id
 WHERE p.owner_id=$1 AND p.id=$2 AND p.deleted_at IS NULL AND ra.revision=$3 AND a.state='ready'`

export async function readProject(db: Db, owner: string, id: string) {
  const row = await projectRow(db, owner, id)
  const { rows } = await db.query<File>(filesQuery, [owner, id, row.head_revision])
  if (rows.length !== assetIds(row.snapshot).length) throw new CabinetError(503, 'RevisionUnavailable')
  return {
    ...mapHead(row),
    files: rows.map(file => ({ assetId: file.id, kind: file.kind, mime: file.mime, bytes: file.bytes, sha256: file.sha256,
      rawWidth: file.raw_width, rawHeight: file.raw_height, width: file.width, height: file.height,
      url: fileUrl(id, row.head_revision, file.id) })),
  }
}

export async function readFile(db: Db, owner: string, id: string, revision: number, asset: string) {
  const { rows: [file] } = await db.query<File>(filesQuery + ' AND a.id=$4', [owner, id, revision, asset])
  return file ?? notFound()
}

function assetIds(snapshot: Snapshot) {
  const ids = new Set(snapshot.frames.map(frame => frame.sourceId))
  if (snapshot.thumbnailAssetId) ids.add(snapshot.thumbnailAssetId)
  return [...ids]
}

async function checkFiles(db: PoolClient, owner: string, snapshot: Snapshot, scope: Scope, previous?: string) {
  const ids = assetIds(snapshot)
  if (!ids.length) return
  const { rows } = await db.query<{ id: string; kind: Kind; width: number; height: number }>(`
    SELECT a.id,a.kind,a.width,a.height
    FROM cabinet_assets a JOIN cabinet_upload_intents u ON u.id=a.id
    WHERE a.owner_id=$1 AND a.state='ready' AND a.id=ANY($2::uuid[]) AND
      ((u.scope_kind=$3 AND u.scope_id=$4 AND u.state='ready' AND u.expires_at>now()) OR EXISTS(
        SELECT 1 FROM cabinet_revision_assets ra JOIN cabinet_projects p ON p.id=ra.project_id
        WHERE ra.asset_id=a.id AND p.id=$5 AND p.owner_id=$1 AND p.deleted_at IS NULL))
    ORDER BY a.id FOR UPDATE OF a`, [owner, ids, scope.kind, scope.id, previous ?? null])
  if (rows.length !== ids.length) return conflict('AssetsNotReady')
  const files = new Map(rows.map(row => [row.id, row]))
  if (snapshot.thumbnailAssetId && files.get(snapshot.thumbnailAssetId)?.kind !== 'thumbnail') invalid()
  for (const frame of snapshot.frames as Frame[]) {
    const file = files.get(frame.sourceId)
    if (!file || file.kind !== 'source' || (frame.detail && !validCrop(frame.detail.rect, file))) return invalid()
    if (frame.fit?.rect && !validFitRect(frame.fit.rect, file)) invalid('InvalidFit')
  }
}

async function checkQuota(db: PoolClient, owner: string, snapshot: Snapshot, replacing?: string) {
  const { rows: [usage] } = await db.query<{ bytes: string }>(`
    SELECT coalesce(sum(u.bytes),0)::text AS bytes FROM cabinet_upload_intents u WHERE u.id IN (
      SELECT ra.asset_id FROM cabinet_revision_assets ra
      JOIN cabinet_projects p ON p.id=ra.project_id AND p.head_revision=ra.revision
      WHERE p.owner_id=$1 AND p.deleted_at IS NULL AND p.id IS DISTINCT FROM $2::uuid
      UNION SELECT unnest($3::uuid[]))`, [owner, replacing ?? null, assetIds(snapshot)])
  const maxBytes = 1024 ** 3
  if (Number(usage.bytes) > maxBytes) {
    return conflict('QuotaExceeded', { byteLimit: maxBytes, bytes: Number(usage.bytes) })
  }
}

async function addRevision(db: PoolClient, owner: string, id: string, revision: number, render: number, snapshot: Snapshot) {
  await db.query(`
    INSERT INTO cabinet_revisions(project_id,owner_id,revision,render_revision,project_name,snapshot)
    VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [id, owner, revision, render, snapshot.projectName, JSON.stringify(snapshot)])
  const ids = assetIds(snapshot)
  if (!ids.length) return
  await db.query(`
    INSERT INTO cabinet_revision_assets(project_id,owner_id,revision,asset_id,kind)
    SELECT $1,$2,$3,id,kind FROM cabinet_assets WHERE id=ANY($4::uuid[])`, [id, owner, revision, ids])
}

// operation() locks the account until commit, serializing name checks and writes.
export async function checkProjectNameAndLimit(db: PoolClient, owner: string, name: string, except?: string, limit = 1) {
  const { rows } = await db.query<{ project_name: string; template_id: string }>(`
    SELECT r.project_name, r.snapshot->'template'->>'id' AS template_id FROM cabinet_projects p
    JOIN cabinet_revisions r ON r.project_id=p.id AND r.revision=p.head_revision
    WHERE p.owner_id=$1 AND p.deleted_at IS NULL AND p.id IS DISTINCT FROM $2::uuid`, [owner, except ?? null])
  const count = limit === 1 ? rows.filter(row => canUseTemplate(row.template_id)).length : rows.length
  if (!except && count >= limit) return conflict('ProjectLimitReached', { projectLimit: limit })
  const normalized = name.trim().toLowerCase()
  if (rows.some(row => row.project_name.trim().toLowerCase() === normalized)) return conflict('ProjectNameTaken')
}

export async function publishNew(db: PoolClient, auth: Session, snapshot: Snapshot, scope: Scope, original?: string) {
  const owner = auth.accountId
  requireTemplate(auth, snapshot)
  await checkProjectNameAndLimit(db, owner, snapshot.projectName, undefined, projectLimit(auth))
  await checkFiles(db, owner, snapshot, scope, original)
  await checkQuota(db, owner, snapshot)
  const id = randomUUID()
  await db.query('INSERT INTO cabinet_projects(id,owner_id,head_revision) VALUES ($1,$2,1)', [id, owner])
  await addRevision(db, owner, id, 1, 1, snapshot)
  return mapHead(await projectRow(db, owner, id))
}

export function requireTemplate(auth: Session, snapshot: Snapshot) {
  if (!canUseTemplate(snapshot.template.id, auth)) throw new CabinetError(403, 'ProRequired')
}

export async function createProject(db: PoolClient, auth: Session, input: Pick<Snapshot, 'projectName' | 'template'>) {
  return publishNew(db, auth, {
    ...input, schemaVersion: supportsSchemaV1(input.template.id) ? 1 : 2, frames: [], thumbnailAssetId: null,
    series: { appName: '', exportFormat: 'png', gradientOverride: null },
  }, { kind: 'project', id: randomUUID() })
}

const renderMetadata = ({ template, frames, series }: Snapshot) => {
  const activeSeries: Series = { ...series }
  delete activeSeries.v3ByTemplate
  if (activeSeries.v3) activeSeries.v3 = activeSeriesComposition(activeSeries.v3)
  return { template, frames: frames.map(frame => frameComposition(frame, template.id)), series: activeSeries }
}

export async function publishHead(
  db: PoolClient, owner: string, row: ProjectRow, proposed: Snapshot,
) {
  if (proposed.projectName !== row.snapshot.projectName) await checkProjectNameAndLimit(db, owner, proposed.projectName, row.id)
  const changedRender = canonical(renderMetadata(row.snapshot)) !== canonical(renderMetadata(proposed))
  const changedThumbnail = canonical(thumbnailComposition(row.snapshot) ?? null) !== canonical(thumbnailComposition(proposed) ?? null)
  const snapshot = changedThumbnail ? proposed : { ...proposed, thumbnailAssetId: row.snapshot.thumbnailAssetId }
  if (canonical(snapshot) === canonical(row.snapshot)) return mapHead(row)
  await checkFiles(db, owner, snapshot, { kind: 'project', id: row.id }, row.id)
  await checkQuota(db, owner, snapshot, row.id)
  const revision = row.head_revision + 1
  await addRevision(db, owner, row.id, revision, row.render_revision + Number(changedRender), snapshot)
  await db.query('UPDATE cabinet_projects SET head_revision=$2,updated_at=clock_timestamp() WHERE id=$1', [row.id, revision])
  return mapHead(await projectRow(db, owner, row.id))
}

export async function markExport(db: PoolClient, auth: Session, id: string, revision: number, renderRevision: number) {
  const owner = auth.accountId
  const row = await projectRow(db, owner, id, true)
  if (row.pending_delete) return conflict('DeletionPending')
  const { rows: [saved] } = await db.query<{ snapshot: Snapshot }>(`
    SELECT snapshot FROM cabinet_revisions
    WHERE project_id=$1 AND revision=$2 AND render_revision=$3`,
  [id, revision, renderRevision])
  if (saved) requireTemplate(auth, saved.snapshot)
  if (!saved || !canExport(saved.snapshot)) return conflict('ExportRevisionUnavailable')
  await db.query(`
    UPDATE cabinet_projects SET last_exported_render_revision=greatest(last_exported_render_revision,$2) WHERE id=$1`,
  [id, renderRevision])
  const current = mapHead(await projectRow(db, owner, id))
  return { status: current.status, renderRevision: current.renderRevision }
}
