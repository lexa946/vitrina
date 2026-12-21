import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { S3Client } from '@aws-sdk/client-s3'
import { createCabinet } from '../../src/app'
import { migrate } from '../../src/db'
import { cookieName, hash } from '../../src/auth'
import { billing,testGateway,type Gateway } from '../../src/billing'

test('reject live credentials', () => assert.throws(() => testGateway('123','live_fake')))

test('test checkout, webhook verification, expiry, manual purchase and refunds', {skip:!process.env.BILLING_TEST_URL},async t => {
  const connectionString = process.env.BILLING_TEST_URL
  const schema = 'billing_'+randomUUID().replaceAll('-','')
  const root = new Pool({connectionString})
  await root.query('CREATE SCHEMA '+schema)
  const pool = new Pool({connectionString,options:'-c search_path='+schema})
  const origin = 'https://example.test'
  const client = new S3Client({})
  let paid = false, refund = '0.00', creates = 0
  const gateway:Gateway = async (id,body) => {
    if (body) {
      creates++
      assert.deepEqual((body as any).amount,{ value:'490.00',currency:'RUB' })
      assert.deepEqual(Object.keys(body).sort(), ['amount','capture','confirmation','description','metadata'])
      assert.deepEqual((body as any).confirmation, {type:'redirect',return_url:origin+'/account?payment=return'})
    }
    const order = id.replace('pay-','')
    return { id:'pay-'+order,metadata:{order},test:true,paid,status:paid?'succeeded':'pending',
      amount:{value:'490.00',currency:'RUB'},refunded_amount:{value:refund,currency:'RUB'},
      confirmation:{confirmation_url:'https://example.test/pay'} }
  }
  const app = createCabinet({pool,client,bucket:'test',origin,gateway,adminEmails:'billing@example.org',sendCode:async()=>{}})
  t.after(async () => {
    await app.close()
    client.destroy()
    await pool.end()
    await root.query('DROP SCHEMA '+schema+' CASCADE')
    await root.end()
  })
  await migrate(pool)
  const id=randomUUID(), token=randomBytes(32).toString('base64url'), csrf=randomUUID()
  await pool.query("INSERT INTO cabinet_accounts(id,email) VALUES ($1,'billing@example.org')",[id])
  await pool.query('INSERT INTO cabinet_sessions(token_hash,account_id,csrf) VALUES ($1,$2,$3)',[hash(token),id,csrf])
  const headers={origin,cookie:cookieName+'='+token,'x-csrf-token':csrf,'x-skrinpak-account':id}
  const checkout=()=>app.inject({method:'POST',url:'/api/v1/billing',headers,payload:{}})
  const read=async ()=>(await pool.query('SELECT * FROM cabinet_accounts')).rows[0]
  const history = async () => (await app.inject({url:'/api/v1/billing',headers})).json()
  assert.deepEqual(await history(), { enabled:true, rows:[] })
  const report=()=>app.inject({url:'/api/v1/admin/billing?days=7',headers})
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  assert.deepEqual((await report()).json().rows, [])
  await pool.query('UPDATE cabinet_sessions SET email_verified=false')
  const results=await Promise.all([checkout(),checkout()])
  assert.equal(results[0].statusCode,200,results[0].body)
  assert.equal(creates,1)
  const provider=(await pool.query('SELECT provider_id FROM pro_payments')).rows[0].provider_id
  const notify=()=>app.inject({method:'POST',url:'/api/v1/billing/webhook',payload:{event:'payment.succeeded',object:{id:provider}}})
  await notify()
  assert.equal((await read()).is_pro,false)
  paid=true
  await Promise.all([notify(),notify()])
  const purchases = await history()
  assert.deepEqual(Object.keys(purchases.rows[0]).sort(), ['created_at','id','refunded','status'])
  assert.equal(typeof purchases.rows[0].refunded, 'string')
  const account=await read()
  assert.ok(!('renewal_method' in account))
  assert.ok(Math.abs((account.pro_expires_at-Date.now())/86400000-365)<2)
  let notices=0
  const reminder=billing(pool,origin,gateway,async()=>{notices++})
  await pool.query("UPDATE cabinet_accounts SET pro_expires_at=now()+interval '2 days'")
  await pool.query("UPDATE pro_payments SET granted_until=(SELECT pro_expires_at FROM cabinet_accounts)")
  await reminder.tick()
  await reminder.tick()
  assert.equal(notices,1)
  await pool.query("UPDATE cabinet_accounts SET pro_expires_at=now()-interval '1 minute'")
  const worker=billing(pool,origin,gateway)
  await Promise.all([worker.tick(),worker.tick()])
  assert.equal(creates,1)
  assert.ok((await read()).pro_expires_at<Date.now())
  assert.equal((await history()).rows.length,1)
  assert.equal((await checkout()).statusCode,200)
  assert.equal(creates,2)
  assert.ok((await read()).pro_expires_at>Date.now())
  const latest = (await history()).rows[0]
  const original = purchases.rows[0].id
  const renewedUntil = (await read()).pro_expires_at
  refund='490.00'
  await worker.sync(id, original)
  assert.deepEqual((await read()).pro_expires_at, renewedUntil)
  refund='100.00'
  await worker.sync(id,latest.id)
  assert.equal((await read()).is_pro,true)
  refund='490.00'
  await worker.sync(id,latest.id)
  assert.equal((await read()).is_pro,false)
  assert.equal((await report()).statusCode,404)
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  const result=await report()
  assert.equal(result.statusCode,200,result.body)
  assert.deepEqual(Object.keys(result.json()).sort(), ['active','buyers','enabled','registrations','rows'])
  assert.deepEqual(Object.keys(result.json().rows[0]).sort(), ['created_at','email','id','receipt_sent','refunded','status'])
  assert.equal(result.json().buyers,1)
  assert.equal(result.json().rows.length,2)
})

test('upgrade preserves paid access and reconciles only registered legacy orders', {skip:!process.env.BILLING_TEST_URL}, async () => {
  const pool = new Pool({connectionString:process.env.BILLING_TEST_URL})
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const schema = 'upgrade_' + randomBytes(8).toString('hex')
    await db.query('CREATE SCHEMA ' + schema)
    await db.query('SET LOCAL search_path TO ' + schema)
    await db.query('CREATE TABLE cabinet_accounts(id uuid PRIMARY KEY, is_pro boolean, pro_expires_at timestamptz)')
    const run = async (file:string) => db.query(await readFile(new URL('../../migrations/' + file, import.meta.url), 'utf8'))
    await run('007_billing.sql')
    await db.query(`INSERT INTO cabinet_accounts VALUES
      (gen_random_uuid(), true, '2030-01-01', 'old', NULL),
      (gen_random_uuid(), false, NULL, 'old', NULL)`)
    await db.query(`INSERT INTO pro_payments(id,account_id,recurring,consent,status,provider_id)
      SELECT gen_random_uuid(),id,true,true,'pending',CASE WHEN is_pro THEN 'registered' END FROM cabinet_accounts
      UNION ALL SELECT gen_random_uuid(),id,false,true,'succeeded','paid' FROM cabinet_accounts WHERE is_pro`)
    await run('008_one_time_payments.sql')
    const orders = await db.query('SELECT provider_id,status FROM pro_payments ORDER BY provider_id')
    assert.deepEqual(orders.rows, [
      {provider_id:'paid',status:'succeeded'}, {provider_id:'registered',status:'pending'}, {provider_id:null,status:'canceled'},
    ])
    assert.equal((await db.query("SELECT 1 FROM cabinet_accounts WHERE is_pro AND pro_expires_at='2030-01-01'")).rowCount,1)
  } finally {
    await db.query('ROLLBACK')
    db.release()
    await pool.end()
  }
})
