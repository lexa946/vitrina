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
import { earlyEnd } from '../../src/subscription'
import { bindEnvironment } from '../../src/payment-environment'
import { deleteAccount } from '../../src/delete-account'

test('daily refund counts full days, leap years and prior compensation',()=>{
  const day=86400000
  const p={eligible:true,paid_at:new Date(0),granted_until:new Date(366*day),refunded:'0.00'}
  assert.equal(earlyEnd(p,day-1)?.cents,49000)
  assert.equal(earlyEnd(p,183*day)?.cents,24500)
  assert.equal(earlyEnd({...p,refunded:'250.00'},183*day)?.cents,0)
  assert.equal(earlyEnd(p,366*day),null)
  assert.equal(earlyEnd({...p,eligible:false},day),null)
})

test('reject live credentials', () => assert.throws(() => testGateway('123','live_fake')))

// Opt in separately: creates one unpaid checkout in the sandbox merchant account.
test('recover from outage and lost create response with the same YooKassa test order',
  {skip:!process.env.BILLING_TEST_URL || process.env.YOOKASSA_RECOVERY_TEST!=='1'},async t=>{
  const gateway=testGateway(process.env.YOOKASSA_TEST_SHOP_ID,process.env.YOOKASSA_TEST_SECRET)
  assert.ok(gateway)
  const connectionString=process.env.BILLING_TEST_URL
  const schema='recovery_'+randomUUID().replaceAll('-','')
  const root=new Pool({connectionString})
  await root.query('CREATE SCHEMA '+schema)
  const pool=new Pool({connectionString,options:'-c search_path='+schema})
  t.after(async()=>{
    await pool.end()
    await root.query('DROP SCHEMA '+schema+' CASCADE')
    await root.end()
  })
  await migrate(pool)
  const account=randomUUID()
  await pool.query("INSERT INTO cabinet_accounts(id,email) VALUES ($1,'recovery@example.org')",[account])
  const origin='http://localhost:8905'
  const offline=billing(pool,origin,async()=>{throw Error('offline')})
  await assert.rejects(offline.start(account),/offline/)
  const pending=(await pool.query('SELECT * FROM pro_payments')).rows[0]
  assert.equal(pending.status,'pending')
  let provider:string|undefined
  const lost=billing(pool,origin,async(id,body)=>{
    assert.equal(id,pending.id)
    const result=await gateway(id,body) as {test:boolean;id:string}
    assert.equal(result.test,true)
    provider=result.id
    throw Error('lost response')
  })
  await assert.rejects(lost.start(account),/lost response/)
  await pool.query("UPDATE pro_payments SET created_at=now()-interval '1 minute'")
  await billing(pool,origin,gateway).tick()
  const rows=(await pool.query('SELECT * FROM pro_payments')).rows
  assert.equal(rows.length,1)
  assert.ok(provider)
  assert.equal(rows[0].provider_id,provider)
  assert.equal(rows[0].status,'pending')
  assert.equal((await pool.query('SELECT is_pro FROM cabinet_accounts')).rows[0].is_pro,false)
})

test('test checkout, webhook verification, expiry, manual purchase and refunds', {skip:!process.env.BILLING_TEST_URL},async t => {
  const connectionString = process.env.BILLING_TEST_URL
  const schema = 'billing_'+randomUUID().replaceAll('-','')
  const root = new Pool({connectionString})
  await root.query('CREATE SCHEMA '+schema)
  const pool = new Pool({connectionString,options:'-c search_path='+schema})
  const origin = 'https://example.test'
  const client = new S3Client({})
  let paid = false, refund = '0.00', creates = 0
  let delayed=false
  const refunds:{payment_id:string;status:string}[]=[]
  let rejectNext=false
  const gateway:Gateway = async (id,body,resource) => {
    if (resource==='refunds') {
      if(rejectNext) {
        rejectNext=false
        return {rejected:true}
      }
      const request = body as {payment_id:string;amount:{value:string;currency:string}}
      assert.ok(request.payment_id.startsWith('pay-'))
      assert.equal(request.amount.currency,'RUB')
      const entry={...request,id:'refund-'+id,created_at:new Date().toISOString(),status:delayed?'pending':'succeeded'}
      refunds.push(entry)
      if (delayed) return entry
      refund=(Number(refund)+Number(request.amount.value)).toFixed(2)
      return entry
    }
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
  gateway.refunds=async payment=>refunds.filter(r=>r.payment_id===payment)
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
  const config={mode:'test' as const,shop:'101',gateway:Object.assign(async()=>({}),{verify:async()=>{}})}
  await bindEnvironment(pool,config)
  await assert.rejects(bindEnvironment(pool,{...config,mode:'live'}),/another mode/)
  await assert.rejects(bindEnvironment(pool,{...config,shop:'102'}),/another mode/)
  assert.equal((await app.inject({method:'POST',url:'/api/v1/billing',headers,payload:{mode:'live'}})).statusCode,409)
  const paused=billing(pool,origin,Object.assign(async()=>({}),{paused:true}))
  await assert.rejects(paused.start(id))
  const read=async ()=>(await pool.query('SELECT * FROM cabinet_accounts')).rows[0]
  const history = async () => (await app.inject({url:'/api/v1/billing',headers})).json()
  assert.deepEqual(await history(), { mode:'test',checkoutEnabled:true,enabled:true, rows:[] })
  const report=()=>app.inject({url:'/api/v1/admin/billing?days=7',headers})
  const ledger=(filter='')=>app.inject({url:'/api/v1/admin/billing/ledger?'+filter,headers})
  const syncReport=(query='')=>app.inject({url:'/api/v1/admin/billing/sync'+query,headers})
  const check=(id:string)=>app.inject({method:'POST',url:'/api/v1/admin/billing/sync',headers,payload:{mode:'test',id}})
  assert.equal((await syncReport()).statusCode,404)
  assert.equal((await check(randomUUID())).statusCode,404)
  assert.equal((await ledger()).statusCode,404)
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  assert.deepEqual((await report()).json().rows, [])
  await pool.query('UPDATE cabinet_sessions SET email_verified=false')
  const restricted=Object.assign(async()=>{throw Error('unexpected provider call')},{
    mode:'test' as const,testEmails:new Set(['billing@example.org'])})
  const publicApp=createCabinet({pool,client,bucket:'test',origin,gateway:restricted})
  t.after(()=>publicApp.close())
  const publicCheckout=(h=headers)=>publicApp.inject({method:'POST',url:'/api/v1/billing',headers:h,payload:{mode:'test'}})
  const available=async()=>(await publicApp.inject({url:'/api/v1/billing',headers})).json().checkoutEnabled
  assert.equal(await available(),false)
  assert.equal((await publicCheckout()).statusCode,403)
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  assert.equal(await available(),true)
  assert.equal((await publicCheckout({...headers,origin:'https://other.example.org'})).statusCode,403)
  assert.equal((await publicCheckout({...headers,'x-csrf-token':randomUUID()})).statusCode,403)
  restricted.testEmails.clear()
  assert.equal(await available(),false)
  for(let n=0;n<9;n++)assert.equal((await publicCheckout()).statusCode,403)
  assert.equal((await publicCheckout()).statusCode,429)
  assert.equal((await pool.query('SELECT FROM pro_payments')).rowCount,0)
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
  const liveMock:Gateway=async key=>({...await gateway(key) as object,test:false})
  const purchaseId=purchases.rows[0].id
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  assert.equal((await check(purchaseId)).statusCode,200)
  assert.equal((await syncReport('?event=webhook&state=done&q='+provider.slice(-8))).json().found,1)
  assert.equal((await syncReport('?event=scan')).json().found,1)
  assert.equal((await syncReport('?state=unknown')).json().found,0)
  assert.equal((await syncReport('?event=invalid')).statusCode,422)
  assert.equal((await syncReport()).json().rows.find((r:{event:string})=>r.event==='payment.succeeded').deliveries,3)
  await pool.query('UPDATE cabinet_sessions SET email_verified=false')
  await assert.rejects(billing(pool,origin,liveMock).sync(id,purchaseId))
  liveMock.mode='live'
  assert.equal((await billing(pool,origin,liveMock).sync(id,purchaseId)).status,'succeeded')
  const wrongMode:Gateway=async key=>gateway(key)
  wrongMode.mode='live'
  await assert.rejects(billing(pool,origin,wrongMode).sync(id,purchaseId))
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
  refund='0.00'
  const requestRefund = (previous:number,cents:number)=>app.inject({
    method:'POST',url:'/api/v1/admin/billing/refund',headers,payload:{id:latest.id,previous,cents,reason:'Test refund'}
  })
  assert.equal((await requestRefund(0,10000)).statusCode,404)
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  assert.equal((await requestRefund(0,0)).statusCode,422)
  assert.equal((await app.inject({method:'POST',url:'/api/v1/admin/billing/refund',headers,
    payload:{id:latest.id,previous:0,cents:10000,reason:'   '}})).statusCode,422)
  rejectNext=true
  assert.equal((await requestRefund(0,10000)).statusCode,409)
  const rejected=(await ledger('status=rejected')).json()
  assert.equal(rejected.total,1)
  assert.equal(rejected.returned,0)
  assert.equal((await requestRefund(0,10000)).statusCode,200)
  assert.equal(refund,'100.00')
  assert.equal((await requestRefund(0,10000)).statusCode,409)
  assert.equal((await requestRefund(10000,39001)).statusCode,409)
  assert.equal((await read()).is_pro,true)
  assert.equal((await requestRefund(10000,39000)).statusCode,200)
  assert.equal(refund,'490.00')
  const journal=await ledger('kind=refund&status=succeeded&q='+latest.id)
  assert.equal(journal.statusCode,200,journal.body)
  assert.equal(journal.json().total,2)
  assert.equal(journal.json().returned,49000)
  assert.equal(journal.json().rows[0].actor,'billing@example.org')
  assert.equal(journal.json().rows[0].reason,'Test refund')
  assert.equal((await ledger('from=2020-01-02&to=2020-01-01')).statusCode,422)
  await pool.query('UPDATE cabinet_sessions SET email_verified=false')
  assert.equal((await read()).is_pro,false)
  assert.equal((await report()).statusCode,404)
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  const result=await report()
  assert.equal(result.statusCode,200,result.body)
  assert.deepEqual(Object.keys(result.json()).sort(), ['active','buyers','checkoutEnabled','enabled','mode','registrations','rows'])
  assert.deepEqual(Object.keys(result.json().rows[0]).sort(), ['created_at','email','ended','granted_until','id','provider_id','quote','receipt_sent','refund_pending','refunded','status'])
  assert.equal(result.json().buyers,1)
  assert.equal(result.json().rows.length,2)
  refund='0.00'
  await pool.query('UPDATE cabinet_sessions SET email_verified=false')
  assert.equal((await checkout()).statusCode,200)
  await pool.query('UPDATE cabinet_sessions SET email_verified=true')
  const order=(await history()).rows[0].id
  await pool.query(`UPDATE pro_payments SET paid_at=now()-interval '100 days',granted_until=now()+interval '265 days' WHERE id=$1`,[order])
  await pool.query('UPDATE cabinet_accounts SET pro_expires_at=(SELECT granted_until FROM pro_payments WHERE id=$1)',[order])
  const end=(cents:number)=>app.inject({method:'POST',url:'/api/v1/admin/billing/refund',headers,
    payload:{id:order,previous:10000,cents,terminate:true,reason:'Early termination'}})
  const unused=Math.round(49000*265/365)
  refund='100.00'
  assert.equal((await end(unused-10000)).statusCode,409)
  const outside={id:'outside',payment_id:'pay-'+order,status:'succeeded',amount:{currency:'RUB',value:refund},created_at:new Date().toISOString()}
  refunds.push(outside)
  const pendingExternal={...outside,id:'external-pending',status:'pending'}
  refunds.push(pendingExternal)
  assert.equal((await end(unused-10000)).statusCode,409)
  pendingExternal.status='canceled'
  await worker.sync(id,order)
  const row=async()=> (await report()).json().rows.find((r:{id:string})=>r.id===order)
  assert.deepEqual((await row()).quote,{total:365,used:100,unused,cents:unused-10000})
  assert.equal((await end(unused)).statusCode,409)
  delayed=true
  assert.deepEqual((await end(unused-10000)).json(),{ok:false})
  assert.equal((await read()).is_pro,true)
  assert.equal((await end(unused-10001)).statusCode,409)
  const countBeforeRetry=refunds.length
  assert.equal((await end(unused-10000)).statusCode,409)
  assert.equal(refunds.length,countBeforeRetry)
  refunds.at(-1)!.status='succeeded'
  refund=(unused/100).toFixed(2)
  await worker.tick()
  assert.equal((await read()).is_pro,false)
  assert.equal((await row()).ended,true)
  assert.equal((await ledger('kind=termination&status=succeeded')).json().total,1)
  assert.equal((await row()).quote,null)
  // Leaving the checkout may keep a payment pending. Once the provider
  // confirms cancellation a new purchase must get a different order.
  const canceled=billing(pool,origin,async (key,body)=>{
    const order=key.replace('pay-','')
    return {id:'pay-'+order,metadata:{order},test:true,paid:false,
      status:body?'pending':'canceled',amount:{value:'490.00',currency:'RUB'}}
  })
  await canceled.start(id)
  const abandoned=(await history()).rows[0].id
  await canceled.sync(id,abandoned)
  assert.equal((await history()).rows[0].status,'canceled')
  assert.equal((await read()).is_pro,false)
  await canceled.start(id)
  const retry=(await history()).rows[0].id
  assert.notEqual(retry,abandoned)
  await canceled.sync(id,retry)
  await deleteAccount(pool,{send:async()=>({})} as unknown as S3Client,'test',{
    accountId:id,tokenHash:hash(token),email:'billing@example.org',csrf,emailVerified:true
  })
  assert.equal((await read()),undefined)
  assert.equal((await pool.query("SELECT FROM pro_payments WHERE account_id IS NULL AND status='succeeded'")).rowCount,3)
  refund='490.00'
  await worker.sync(null,order)
  assert.equal((await pool.query('SELECT refunded FROM pro_payments WHERE id=$1',[order])).rows[0].refunded,'490.00')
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
