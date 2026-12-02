import { readFile, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import {
  createProjectBody, draftImportBody, exportBody, forkBody, renameBody, snapshot, template, uploadBody,
} from './contracts'
import { challengeBody, verifyBody } from './login'

const id = { type: 'string', format: 'uuid' }
const date = { type: 'string', format: 'date-time' }
const count = { type: 'integer', minimum: 0 }
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
const json = (schema: object) => ({ 'application/json': { schema } })
const required = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties) })
const status = { type: 'string', enum: ['draft', 'exported', 'modified'] }
const model = {
  projectId: id, revision: count, renderRevision: count, updatedAt: date, status,
}
const schemas: Record<string, object> = {
  Snapshot: z.toJSONSchema(snapshot, { io: 'input' }),
  CreateProject: z.toJSONSchema(createProjectBody, { io: 'input' }),
  Rename: z.toJSONSchema(renameBody, { io: 'input' }),
  Upload: z.toJSONSchema(uploadBody, { io: 'input' }),
  Export: z.toJSONSchema(exportBody, { io: 'input' }),
  DraftImport: z.toJSONSchema(draftImportBody, { io: 'input' }),
  Fork: z.toJSONSchema(forkBody, { io: 'input' }),
  Challenge: z.toJSONSchema(challengeBody, { io: 'input' }),
  Verify: z.toJSONSchema(verifyBody, { io: 'input' }),
  Account: required({ id, email: { type: 'string', format: 'email' } }),
  Error: required({ code: { type: 'string' }, requestId: id }),
  Session: {
    type: 'object', properties: { account: { anyOf: [ref('Account'), { type: 'null' }] },
      csrf: { type: 'string' }, testMode: { type: 'boolean' } }, required: ['account', 'testMode'],
  },
  Issued: required({ challengeId: id, resendAfter: count, testCode: { type: 'string', pattern: '^[0-9]{6}$' } }),
  Head: required({ ...model, snapshot: ref('Snapshot') }),
  Detail: required({ ...model, snapshot: ref('Snapshot'), files: { type: 'array', items: ref('File') } }),
  File: required({ assetId: id, kind: { enum: ['source', 'thumbnail'] }, mime: { enum: ['image/png', 'image/jpeg'] },
    bytes: count, sha256: { type: 'string' }, rawWidth: count, rawHeight: count, width: count, height: count, url: { type: 'string' } }),
  Page: required({ projects: { type: 'array', items: required({ ...model, projectName: { type: 'string' }, frameCount: count,
    template: z.toJSONSchema(template), thumbnailUrl: { type: ['string', 'null'] }, deletionPending: { type: 'boolean' } }) },
    nextCursor: { type: ['string', 'null'] } }),
  Intent: { type: 'object', properties: { uploadId: id, expiresAt: date,
    state: { enum: ['empty', 'receiving', 'ready', 'rejected', 'expired'] }, assetId: id }, required: ['uploadId', 'state', 'expiresAt'] },
  Import: required({ importId: id, localRevision: count, projectId: { anyOf: [id, { type: 'null' }] } }),
  Deletion: required({ operationId: id, state: { enum: ['pending', 'deleted'] } }),
  ForkIntent: required({ forkId: id }),
  ForkResult: required({ projectId: id }),
  Creation: required({ creationId: id, projectId: { anyOf: [id, { type: 'null' }] } }),
  ExportResult: required({ status, renderRevision: count }),
}

type Route = { method: string; path: string; operation: string; input?: string; output?: string; codes?: number[];
  public?: boolean; raw?: boolean; ifMatch?: boolean; key?: boolean }
const routes: Route[] = [
  { method: 'post', path: '/auth/challenges', operation: 'issueTestCode', public: true, input: 'Challenge', output: 'Issued', codes: [201] },
  { method: 'post', path: '/auth/verify', operation: 'verifyTestCode', public: true, input: 'Verify', output: 'Session' },
  { method: 'get', path: '/session', operation: 'getSession', public: true, output: 'Session' },
  { method: 'post', path: '/auth/logout', operation: 'logout', codes: [204] },
  { method: 'get', path: '/projects', operation: 'listProjects', output: 'Page' },
  { method: 'get', path: '/projects/{id}', operation: 'getProject', output: 'Detail' },
  { method: 'get', path: '/projects/{id}/revisions/{revision}/files/{assetId}', operation: 'getProjectFile', raw: true },
  { method: 'post', path: '/projects', operation: 'createProject', input: 'CreateProject', output: 'Head', codes: [201], key: true },
  { method: 'put', path: '/projects/{id}/head', operation: 'publishHead', input: 'Snapshot', output: 'Head', ifMatch: true, key: true },
  { method: 'patch', path: '/projects/{id}', operation: 'renameProject', input: 'Rename', output: 'Head', ifMatch: true, key: true },
  { method: 'delete', path: '/projects/{id}', operation: 'deleteProject', output: 'Deletion', codes: [200, 202], ifMatch: true, key: true },
  { method: 'get', path: '/operations/{id}', operation: 'getOperation', output: 'Deletion' },
  { method: 'post', path: '/projects/{id}/duplicate', operation: 'duplicateProject', input: 'Rename', output: 'Head', codes: [201], ifMatch: true, key: true },
  { method: 'post', path: '/projects/{id}/exports', operation: 'markExport', input: 'Export', output: 'ExportResult', key: true },
  { method: 'post', path: '/uploads', operation: 'beginUpload', input: 'Upload', output: 'Intent', codes: [201] },
  { method: 'get', path: '/uploads/{id}', operation: 'getUpload', output: 'Intent' },
  { method: 'put', path: '/uploads/{id}/content', operation: 'putUpload', raw: true, output: 'Intent' },
  { method: 'post', path: '/draft-imports', operation: 'beginImport', input: 'DraftImport', output: 'Import', codes: [201], key: true },
  { method: 'get', path: '/draft-imports/{id}', operation: 'getImport', output: 'Import' },
  { method: 'post', path: '/draft-imports/{id}/commit', operation: 'publishImport', input: 'Snapshot', output: 'Import', codes: [200, 201], key: true },
  { method: 'post', path: '/project-forks', operation: 'beginFork', input: 'Fork', output: 'ForkIntent', codes: [201], key: true },
  { method: 'post', path: '/project-forks/{id}/commit', operation: 'publishFork', input: 'Snapshot', output: 'ForkResult', codes: [200, 201], key: true },
  { method: 'post', path: '/project-creations', operation: 'beginCreation', input: 'CreateProject', output: 'Creation', codes: [201], key: true },
  { method: 'get', path: '/project-creations/{id}', operation: 'getCreation', output: 'Creation' },
  { method: 'post', path: '/project-creations/{id}/commit', operation: 'commitCreation', input: 'Snapshot', output: 'Creation', codes: [200, 201], key: true },
]

const header = (name: string, schema: object = { type: 'string' }) => ({ name, in: 'header', required: true, schema })
const error = { description: 'Код ошибки и ID запроса', content: json(ref('Error')) }
const binary = { schema: { type: 'string', format: 'binary' } }
const paths: Record<string, Record<string, unknown>> = {}
for (const route of routes) {
  const { path, method, operation, input, output, codes = [200] } = route
  const parameters = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) =>
    ({ name, in: 'path', required: true, schema: name === 'revision' ? count : id }))
  if (!route.public) parameters.push(header('X-Vitrina-Account', id) as typeof parameters[number])
  if (!route.public) parameters.push({ ...header('X-Vitrina-Snapshot-Schema', { type: 'string', const: '2' }), required: false } as typeof parameters[number])
  if (method !== 'get') parameters.push(header('Origin') as typeof parameters[number])
  if (!route.public && method !== 'get') parameters.push(header('X-CSRF-Token') as typeof parameters[number])
  if (route.ifMatch) parameters.push(header('If-Match', { type: 'string', pattern: '^"[1-9][0-9]*"$' }) as typeof parameters[number])
  if (route.key) parameters.push(header('Idempotency-Key', id) as typeof parameters[number])
  if (operation === 'listProjects') parameters.push(
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 24 } } as typeof parameters[number],
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } } as typeof parameters[number],
  )
  const content = output ? json(ref(output)) : route.raw ? { 'image/png': binary, 'image/jpeg': binary } : undefined
  const request = input ? json(ref(input)) : route.raw && method === 'put' ? { 'application/octet-stream': binary } : undefined
  const methods = paths[path] ??= {}
  methods[method] = {
    operationId: operation,
    ...(route.public ? { security: [] } : {}),
    parameters,
    ...(request ? { requestBody: { required: true, content: request } } : {}),
    responses: { ...Object.fromEntries(codes.map(code => [code, { description: 'Успех', ...(content ? { content } : {}) }])), default: error },
  }
}
const schema = {
  openapi: '3.1.0', info: { title: 'Витрина · API локальной пробы кабинета', version: '0.1.0' },
  servers: [{ url: '/api/v1' }],
  security: [{ SessionCookie: [] }],
  paths,
  components: { schemas,
    securitySchemes: { SessionCookie: { type: 'apiKey', in: 'cookie', name: '__Host-vitrina-session' } } },
}
const destination = new URL('../openapi.json', import.meta.url)
const content = JSON.stringify(schema, null, 2) + '\n'
if (process.argv.includes('--write')) await writeFile(destination, content)
else if ((await readFile(destination, 'utf8')).replace(/\r\n/g, '\n') !== content) throw Error('OpenAPI is out of sync')
