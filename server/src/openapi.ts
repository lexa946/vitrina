import { readFile, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { eventSchema } from './admin'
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
  Account: required({ id, email: { type: 'string', format: 'email' }, isAdmin: { type: 'boolean' }, proExpiresAt: { anyOf: [date, { type: 'null' }] }, isPro: { type: 'boolean' } }),
  Error: required({ code: { type: 'string' }, requestId: id }),
  AccountSummary: required({ projects: count }),
  Session: {
    type: 'object', properties: { account: { anyOf: [ref('Account'), { type: 'null' }] },
      csrf: { type: 'string' }, testMode: { type: 'boolean' } }, required: ['account', 'testMode'],
  },
  Issued: { ...required({ challengeId: id, resendAfter: count, testCode: { type: 'string', pattern: '^[0-9]{6}$', description: 'Local tests only' } }), required: ['challengeId', 'resendAfter'] },
  Head: required({ ...model, snapshot: ref('Snapshot') }),
  Detail: required({ ...model, snapshot: ref('Snapshot'), files: { type: 'array', items: ref('File') } }),
  File: required({ assetId: id, kind: { enum: ['source', 'thumbnail'] }, mime: { enum: ['image/png', 'image/jpeg'] },
    bytes: count, sha256: { type: 'string' }, rawWidth: count, rawHeight: count, width: count, height: count, url: { type: 'string' } }),
  Page: required({ atLimit: { type: 'boolean' }, projects: { type: 'array', items: required({ ...model, projectName: { type: 'string' }, frameCount: count,
    template: z.toJSONSchema(template), thumbnailUrl: { type: ['string', 'null'] }, locked: { type: 'boolean' }, deletionPending: { type: 'boolean' } }) },
    nextCursor: { type: ['string', 'null'] } }),
  Intent: { type: 'object', properties: { uploadId: id, expiresAt: date,
    state: { enum: ['empty', 'receiving', 'ready', 'rejected', 'expired'] }, assetId: id }, required: ['uploadId', 'state', 'expiresAt'] },
  Import: required({ importId: id, localRevision: count, projectId: { anyOf: [id, { type: 'null' }] } }),
  Deletion: required({ operationId: id, state: { enum: ['pending', 'deleted'] } }),
  ForkIntent: required({ forkId: id }),
  ForkResult: required({ projectId: id }),
  ExportResult: required({ status, renderRevision: count }),
}

type Route = { method: string; path: string; operation: string; input?: string; output?: string; codes?: number[];
  public?: boolean; raw?: boolean; ifMatch?: boolean; key?: boolean }
const routes: Route[] = [
  { method: 'post', path: '/auth/challenges', operation: 'issueLoginCode', public: true, input: 'Challenge', output: 'Issued', codes: [201] },
  { method: 'post', path: '/auth/verify', operation: 'verifyLoginCode', public: true, input: 'Verify', output: 'Session' },
  { method: 'get', path: '/session', operation: 'getSession', public: true, output: 'Session' },
  { method: 'delete', path: '/account', operation: 'deleteAccount', input: 'Challenge', codes: [204] },
  { method: 'get', path: '/account', operation: 'getAccountSummary', output: 'AccountSummary' },
  { method: 'post', path: '/auth/logout-all', operation: 'logoutAll', codes: [204] },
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
]

const header = (name: string, schema: object = { type: 'string' }) => ({ name, in: 'header', required: true, schema })
const error = { description: 'Код ошибки и ID запроса', content: json(ref('Error')) }
const binary = { schema: { type: 'string', format: 'binary' } }
const paths: Record<string, Record<string, unknown>> = {}
for (const route of routes) {
  const { path, method, operation, input, output, codes = [200] } = route
  const parameters: { name: string; in: string; required: boolean; schema: object }[] = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) =>
    ({ name, in: 'path', required: true, schema: name === 'revision' ? count : id }))
  if (!route.public) parameters.push(header('X-Skrinpak-Account', id))
  if (!route.public) parameters.push({ ...header('X-Skrinpak-Snapshot-Schema', { type: 'string', const: '2' }), required: false })
  if (method !== 'get') parameters.push(header('Origin'))
  if (!route.public && method !== 'get') parameters.push(header('X-CSRF-Token'))
  if (route.ifMatch) parameters.push(header('If-Match', { type: 'string', pattern: '^"[1-9][0-9]*"$' }))
  if (route.key) parameters.push(header('Idempotency-Key', id))
  if (operation === 'listProjects') parameters.push(
    { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100, default: 24 } },
    { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
    { name: 'order', in: 'query', required: false, schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' } },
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
for (const name of ['start','events']) {
  paths['/analytics/'+name] = { post: {
    operationId: name === 'start' ? 'startAnalytics' : 'recordAnalyticsEvent',
    security: name === 'start' ? [] : [{ VisitorCookie: [] }],
    parameters: [header('Origin'), header('X-Skrinpak-Metrics',{type:'string',const:'1'})],
    ...(name === 'events' ? {requestBody:{required:true,content:json(z.toJSONSchema(eventSchema))}} : {}),
    responses: {204:{description:'Accepted'},400:{description:'Invalid event'},403:{description:'Rejected'},429:{description:'Rate limit'}},
  }}
}
paths['/admin/users'] = { get: {
  operationId: 'adminUsers',
  parameters: ['q', 'plan', 'order', 'page'].map(name => ({ name, in: 'query', schema: { type: name === 'page' ? 'integer' : 'string' } })),
  responses: { 200: { description: 'Users and cloud project counts', content: json({ type: 'object' }) }, 404: { description: 'Not found' } },
}}
paths['/admin/subscription'] = { put: {
  operationId: 'setSubscription',
  requestBody: { required: true, content: json({ type: 'object', required: ['email', 'isPro'], properties: { email: { type: 'string', format: 'email' }, isPro: { type: 'boolean' }, days: { type: 'integer', minimum: 1, maximum: 3650 }, months: { type: 'integer', enum: [1, 3, 6, 12] }, extendFrom: date } }) },
  responses: { 200: { description: 'Subscription updated' }, 404: { description: 'Not found' } },
}}
paths['/admin/overview'] = { get: {
  operationId:'adminOverview',
  parameters:[{name:'days',in:'query',schema:{type:'string',enum:['1','7','30'],default:'7'}}],
  responses:{200:{description:'Aggregate metrics',content:json({type:'object'})},404:{description:'Not found'},429:{description:'Rate limit'}},
}}
const paymentFields = {
  id, created_at: date, status: { type: 'string', enum: ['pending', 'succeeded', 'canceled'] },
  refunded: { type: 'string' }
}
const flag = { type: 'boolean' }
const accountHeaders = [header('X-Skrinpak-Account', id)]
const mutationHeaders = [...accountHeaders, header('Origin'), header('X-CSRF-Token')]
const success = (schema: object) => ({ 200: { description: 'Success', content: json(schema) } })
const ok = success(required({ ok: flag }))
const paymentMode={type:'string',enum:['test','live'],default:'test'}
const paymentSettings={enabled:flag,checkoutEnabled:flag,mode:paymentMode}
paths['/billing'] = {
  get: {
    operationId: 'billingHistory', parameters: accountHeaders,
    responses: success(required({ ...paymentSettings, rows: {
      type: 'array', items: {...required(paymentFields),properties:{...paymentFields,receipt:{type:'string',format:'uri'}}}
    }}))
  },
  post: {
    operationId: 'checkout', parameters: mutationHeaders,
    requestBody: { required: true, content: json({type:'object',properties:{mode:paymentMode}}) },
    responses: {
      ...success({ type: 'object', required: ['status'], properties: {
        status: paymentFields.status, url: { type: 'string', format: 'uri' }
      }}),
      403: { description: 'Checkout restricted for this session' },
      429: { description: 'Too many checkout attempts' },
      409: { description: 'Subscription or order conflict' },
      503: { description: 'Billing disabled' }
    }
  }
}
paths['/billing/webhook'] = { post: {
  operationId: 'paymentNotification', security: [],
  description: 'The server checks the payment with the provider before applying a notification.',
  requestBody: { required: true, content: json(required({
    event: { type: 'string' }, object: { type: 'object', required: ['id'],
      properties: { id: { type: 'string' }, payment_id: { type: 'string' } } }
  })) },
  responses: ok
}}
paths['/admin/billing/sync'] = {
  get:{operationId:'billingEvents',parameters:[...accountHeaders,
    {name:'event',in:'query',schema:{type:'string',enum:['','webhook','scan','payment.succeeded','payment.canceled','refund.succeeded']}},
    {name:'state',in:'query',schema:{type:'string',enum:['','done','pending','error','review','unknown']}},
    {name:'q',in:'query',schema:{type:'string',maxLength:100}},{name:'page',in:'query',schema:{type:'integer',minimum:1}}],responses:ok},
  post:{operationId:'reconcileBilling',parameters:accountHeaders,requestBody:{required:true,content:json({
    type:'object',required:['mode'],properties:{mode:{type:'string',enum:['test','live']},id:{type:'string',format:'uuid'}}
  })},responses:ok}
}
paths['/admin/billing'] = { get: {
  operationId: 'billingReport', parameters: [...accountHeaders,
    { name: 'days', in: 'query', required: true, description:'0 selects all orders', schema: { type: 'integer', minimum: 0, maximum: 366 } }],
  responses: { ...success(required({
    ...paymentSettings, active: { type: 'string' }, registrations: count, buyers: count,
    rows: { type: 'array', items: required({ ...paymentFields, email: { type: 'string' }, receipt_sent: flag,
      provider_id:{type:['string','null']},granted_until:{type:['string','null'],format:'date-time'},refund_pending:flag,
      ended:flag,quote:{anyOf:[{type:'null'},required({total:count,used:count,unused:count,cents:count})]} }) }
  })), 404: { description: 'Not found' } }
}}
const nullableText={type:['string','null']}
paths['/admin/billing/ledger'] = { get: {
  operationId:'financialLedger',parameters:[...accountHeaders,
    ...['q','kind','status','from','to','page'].map(name=>({name,in:'query',schema:{type:name==='page'?'integer':'string'}}))],
  responses:{...success(required({...paymentSettings,total:count,income:count,returned:count,rows:{type:'array',items:required({
    id,order_id:id,payment_id:nullableText,refund_id:nullableText,occurred:date,requested:date,kind:{type:'string'},
    status:{type:'string'},cents:count,email:nullableText,actor:nullableText,reason:nullableText,refunded:{type:'string'},
    quote:{anyOf:[{type:'null'},required({total:count,used:count,unused:count,cents:count})]}
  })}})),404:{description:'Not found'}}
}}
paths['/admin/billing/refund'] = { post: {
  operationId: 'refundPayment', parameters: mutationHeaders,
  requestBody: { required: true, content: json({type:'object',required:['id','previous','cents','reason'],properties:{
    mode:paymentMode,reason:{type:'string',minLength:1,maxLength:500},
    id, previous:{type:'integer',minimum:0,maximum:48999}, cents:{type:'integer',minimum:0,maximum:49000}, terminate:flag }}) },
  responses: { ...ok, 404: { description: 'Not found' }, 409:{description:'Refund conflict or rejection'} }
}}
paths['/admin/billing/receipts'] = {
  get:{operationId:'receiptQueue',parameters:accountHeaders,responses:success(required({live:flag,rows:{type:'array',items:{type:'object'}}}))},
  post:{operationId:'recordReceipt',parameters:mutationHeaders,requestBody:{required:true,content:json({
    type:'object',required:['id','mode','cents','revision','action'],properties:{id,mode:{const:'live'},cents:count,
      revision:{anyOf:[id,{type:'null'}]},action:{enum:['issue','retry','cancel']},url:{type:'string',format:'uri'}}
  })},responses:ok}
}
paths['/admin/billing/receipt'] = { post: {
  operationId: 'markReceipt', parameters: mutationHeaders,
  requestBody: { required: true, content: json(required({ id })) },
  responses: { ...ok, 404: { description: 'Not found' } }
}}

const schema = {
  openapi: '3.1.0', info: { title: 'СкринПак · API локальной пробы кабинета', version: '0.1.0' },
  servers: [{ url: '/api/v1' }],
  security: [{ SessionCookie: [] }],
  paths,
  components: { schemas,
    securitySchemes: { VisitorCookie: { type:'apiKey', in:'cookie', name:'__Host-skrinpak-visitor' }, SessionCookie: { type: 'apiKey', in: 'cookie', name: '__Host-skrinpak-session' } } },
}
const destination = new URL('../openapi.json', import.meta.url)
const content = JSON.stringify(schema, null, 2) + '\n'
if (process.argv.includes('--write')) await writeFile(destination, content)
else if ((await readFile(destination, 'utf8')).replace(/\r\n/g, '\n') !== content) throw Error('OpenAPI is out of sync')
