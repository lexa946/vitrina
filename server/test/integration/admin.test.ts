import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { S3Client } from '@aws-sdk/client-s3'
import { createCabinet } from '../../src/app'
import { migrate } from '../../src/db'
import { cookieName, hash } from '../../src/auth'

test('private reports, browser event limits and cohort counts', { skip: !process.env.ADMIN_TEST_URL }, async t => {
  const connectionString = process.env.ADMIN_TEST_URL
  const schema = 'test_'+randomBytes(8).toString('hex')
  const root = new Pool({ connectionString })
  await root.query('CREATE SCHEMA '+schema)
  const pool = new Pool({connectionString, options:'-c search_path='+schema})
  const origin = 'https://example.test'
  const client = new S3Client({})
  const options = { pool, client, bucket:'test', origin, adminEmails:'other@example.org; Admin@example.org ;',
    analyticsSecret:'a'.repeat(32) }
  let code = ''
  const app = createCabinet({...options,loginSecret:'b'.repeat(32),sendCode:async (_,value) => {code=value}})
  const testOrigin = 'http://localhost:8905'
  const testOptions = {...options, localTestAuth:true, loginSecret:'c'.repeat(32)}
  const insecure = createCabinet(testOptions)
  const local = createCabinet({...testOptions, origin:testOrigin})
  t.after(async () => {
    await app.close()
    await insecure.close()
    await local.close()
    client.destroy()
    await pool.end()
    await root.query('DROP SCHEMA '+schema+' CASCADE')
    await root.end()
  })
  await migrate(pool)
  await migrate(pool)
  async function login(email:string) {
    const id = randomUUID()
    const token = randomBytes(32).toString('base64url')
    await pool.query('INSERT INTO cabinet_accounts(id,email) VALUES ($1,$2)', [id,email])
    await pool.query('INSERT INTO cabinet_sessions(token_hash,account_id,csrf) VALUES ($1,$2,$3)',[hash(token),id,randomUUID()])
    return {cookie:cookieName+'='+token}
  }
  const legacy = await login('admin@example.org')
  const challenge = await app.inject({method:'POST',url:'/api/v1/auth/challenges',headers:{origin},
    payload:{email:'admin@example.org'}})
  assert.equal(challenge.statusCode,201)
  const verify = await app.inject({method:'POST',url:'/api/v1/auth/verify',
    headers:{origin,cookie:challenge.cookies[0].name+'='+challenge.cookies[0].value},
    payload:{challengeId:challenge.json().challengeId,code}})
  assert.equal(verify.statusCode,200)
  assert.equal(verify.json().account.isAdmin,true)
  const admin = {cookie:cookieName+'='+verify.cookies.find(c=>c.name===cookieName)!.value}
  const issued = await local.inject({method:'POST',url:'/api/v1/auth/challenges',headers:{origin:testOrigin},
    payload:{email:'other@example.org'}})
  assert.equal(issued.statusCode,201)
  const checked = await local.inject({method:'POST',url:'/api/v1/auth/verify',
    headers:{origin:testOrigin,cookie:issued.cookies[0].name+'='+issued.cookies[0].value},
    payload:{challengeId:issued.json().challengeId,code:issued.json().testCode}})
  assert.equal(checked.statusCode,200)
  assert.equal(checked.json().account.isAdmin,true)
  const testAdmin = {cookie:cookieName+'='+checked.cookies.find(c=>c.name===cookieName)!.value}
  const user = await login('user@example.org')
  const sessionUrl = '/api/v1/session'
  assert.equal((await app.inject({url:sessionUrl,headers:admin})).json().account.isAdmin,true)
  assert.equal((await local.inject({url:sessionUrl,headers:testAdmin})).json().account.isAdmin,true)
  assert.equal((await local.inject({url:sessionUrl,headers:user})).json().account.isAdmin,false)
  assert.equal((await app.inject({url:sessionUrl,headers:testAdmin})).json().account.isAdmin,false)
  const url = '/api/v1/admin/overview'
  for (const path of ['/admin',url]) {
    for (const headers of [{},legacy,user,{...user,'x-admin-email':'admin@example.org'}, {...admin,origin:'https://other.example'}]) {
      assert.equal((await app.inject({url:path,headers})).statusCode,404)
    }
    assert.equal((await local.inject({url:path,headers:testAdmin})).statusCode,200)
    assert.equal((await local.inject({url:path,headers:user})).statusCode,404)
    assert.equal((await local.inject({url:path})).statusCode,404)
    assert.equal((await app.inject({url:path,headers:testAdmin})).statusCode,404)
    assert.equal((await insecure.inject({url:path,headers:admin})).statusCode,404)
  }
  const headers = {origin,'x-skrinpak-metrics':'1'}
  const start = await app.inject({method:'POST',url:'/api/v1/analytics/start',headers})
  assert.equal(start.statusCode,204)
  const cookie = start.headers['set-cookie']!.toString().split(';')[0]
  const send = (payload:object, token=cookie, source=origin) => app.inject({method:'POST',url:'/api/v1/analytics/events',
    headers:{...headers,cookie:token,origin:source},payload})
  for (const kind of ['home','catalog']) assert.equal((await send({kind,id:randomUUID()})).statusCode,204)
  const series = randomUUID()
  const event = (kind:string) => ({kind,id:randomUUID(),template:'clean',series})
  assert.equal((await send(event('open'),'')).statusCode,403)
  assert.equal((await send(event('open'),cookie+'x')).statusCode,403)
  assert.equal((await send(event('open'),cookie,'https://other.example')).statusCode,403)
  assert.equal((await send({...event('open'),email:'test@example.org'})).statusCode,400)
  assert.equal((await send(event('payment_succeeded'))).statusCode,400)
  for (const kind of ['template','import','accepted','editor','ready','download','download']) {
    const payload = event(kind)
    assert.equal((await send(payload)).statusCode,204)
    assert.equal((await send(payload)).statusCode,204)
  }
  const response = await app.inject({url,headers:admin})
  assert.equal(response.statusCode,200,response.body)
  const data = response.json()
  assert.equal(data.registrations,3)
  assert.equal(data.funnel.imports,1)
  assert.equal(data.created,1)
  assert.equal(data.downloaded,1)
  assert.equal(data.events.download.hits,2)
  assert.equal(data.templates.clean,1)
  assert.doesNotMatch(response.body, /example.org|@/)
  const html = await app.inject({url:'/admin?days=30',headers:admin})
  assert.equal(html.statusCode,200)
  assert.equal(html.headers['x-accel-redirect'],'/index.html')
  assert.match(String(html.headers['cache-control']),/no-store/)
  for (let i=0;i<90;i++) await send(event('open'))
  assert.equal((await send(event('open'))).statusCode,429)
  await pool.query('UPDATE cabinet_sessions SET revoked_at=now()')
  assert.equal((await app.inject({url,headers:admin})).statusCode,404)
})
