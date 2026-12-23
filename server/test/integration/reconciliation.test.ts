import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Pool } from 'pg'
import { billing,testGateway,type Gateway } from '../../src/billing'
import { migrate } from '../../src/db'

async function fixture(t:import('node:test').TestContext) {
  const connectionString=process.env.BILLING_TEST_URL
  const schema='scan_'+randomUUID().replaceAll('-','')
  const root=new Pool({connectionString})
  await root.query('CREATE SCHEMA '+schema)
  const pool=new Pool({connectionString,options:'-c search_path='+schema})
  t.after(async()=>{
    await pool.end()
    await root.query('DROP SCHEMA '+schema+' CASCADE')
    await root.end()
  })
  await migrate(pool)
  return pool
}

test('replay, outage, stale events, lost refund, unknown order and mode mismatch',
  {skip:!process.env.BILLING_TEST_URL},async t=>{
  const pool=await fixture(t)
  const account=randomUUID(),order=randomUUID()
  await pool.query("INSERT INTO cabinet_accounts(id,email) VALUES ($1,'scan@example.org')",[account])
  await pool.query("INSERT INTO pro_payments(id,account_id,provider_id) VALUES($1,$2,'testpay')",[order,account])
  let offline=true
  let calls=0
  const paused=billing(pool,'http://localhost',Object.assign(async()=>{calls++},{paused:true}))
  await pool.query('UPDATE pro_payments SET provider_id=NULL')
  await assert.rejects(paused.sync(account,order),/BillingDisabled/)
  assert.equal(calls,0)
  await pool.query("UPDATE pro_payments SET provider_id='testpay'")
  const amount={value:'490.00',currency:'RUB'}
  const payment={id:'testpay',metadata:{order},amount,status:'succeeded',test:true,paid:true,refunded_amount:{...amount,value:'0.00'}}
  const refund={id:'return1',payment_id:'testpay',amount,created_at:new Date().toISOString(),status:'succeeded'}
  const gateway:Gateway=async(_,body)=>{assert.equal(body,undefined);if(offline) throw Error();return payment}
  gateway.refunds=async()=>payment.refunded_amount.value==='0.00'?[]:[refund]
  gateway.list=async function*(resource){
    if(resource==='payments') yield payment
    else yield* await gateway.refunds!('testpay')
  }
  const service=billing(pool,'http://localhost',gateway)
  const event={event:'payment.succeeded',object:{id:'testpay'}}
  await assert.rejects(service.webhook(event))
  offline=false
  await pool.query('UPDATE billing_events SET retry_at=now()')
  await service.retry()
  const profile=async()=>(await pool.query('SELECT is_pro,pro_expires_at FROM cabinet_accounts')).rows[0]
  const before=await profile()
  assert.equal(before.is_pro,true)
  await Promise.all([service.webhook(event),service.webhook(event)])
  assert.deepEqual(await profile(),before)
  assert.equal((await pool.query('SELECT deliveries FROM billing_events')).rows[0].deliveries,3)
  await service.webhook({...event,object:{id:'unknown'}})
  await assert.rejects(service.webhook({event:'refund.succeeded',object:{id:'unknown',payment_id:'testpay'}}),/RefundNotConfirmed/)
  assert.equal((await pool.query('SELECT FROM billing_events')).rowCount,1)
  await service.webhook({...event,event:'payment.canceled'})
  assert.equal((await pool.query("SELECT FROM billing_events WHERE state='review'")).rowCount,1)
  await assert.rejects(service.webhook({...event,event:'bogus'}))
  payment.test=false
  await assert.rejects(service.scan())
  payment.test=true
  payment.refunded_amount.value='490.00'
  await service.scan()
  assert.equal((await profile()).is_pro,false)
  await service.webhook(event)
  await service.webhook({event:'refund.succeeded',object:refund})
  await service.scan()
  assert.equal((await pool.query('SELECT FROM pro_refunds')).rowCount,1)
  assert.equal((await profile()).is_pro,false)

  // A different subscription must survive late discovery of a fully refunded payment.
  await pool.query("UPDATE cabinet_accounts SET is_pro=true,pro_expires_at=now()+interval '30 days'")
  const active=await profile()
  const previous={...payment,metadata:{...payment.metadata}}
  gateway.list=async function*(resource){
    if(resource==='payments') {yield previous;yield payment}
    else yield refund
  }
  payment.id='second'
  payment.metadata.order=randomUUID()
  refund.id='return2'
  refund.payment_id=payment.id
  await pool.query('INSERT INTO pro_payments(id,account_id) VALUES($1,$2)',[payment.metadata.order,account])
  assert.equal((await service.scan()).ok,true)
  assert.deepEqual(await profile(),active)
  assert.equal((await pool.query('SELECT FROM pro_refunds')).rowCount,2)
  await pool.query('UPDATE cabinet_accounts SET is_pro=false,pro_expires_at=NULL')
  payment.id='restricted'
  payment.metadata.order=randomUUID()
  payment.refunded_amount.value='0.00'
  gateway.testEmails=new Set(['other@example.org'])
  await pool.query('INSERT INTO pro_payments(id,account_id,provider_id) VALUES($1,$2,$3)',[payment.metadata.order,account,payment.id])
  await service.sync(account,payment.metadata.order)
  assert.equal((await profile()).is_pro,false)
})

// Read-only against YooKassa. Reconstruct only in a disposable, isolated schema.
test('reconcile existing sandbox payments and refunds twice without creating operations',
  {skip:!process.env.BILLING_TEST_URL||process.env.YOOKASSA_SCAN_TEST!=='1'},async t=>{
  const pool=await fixture(t)
  const gateway=testGateway(process.env.YOOKASSA_TEST_SHOP_ID,process.env.YOOKASSA_TEST_SECRET)
  assert.ok(gateway?.list)
  await gateway.verify!()
  let expected=0,returned=0
  for await(const raw of gateway.list('payments')){
    const p=raw as {test:boolean;id:string;status:string;metadata?:{order:string};refunded_amount?:{value:string}}
    assert.equal(p.test,true)
    if(p.status!=='succeeded'||!p.metadata?.order) continue
    await pool.query('INSERT INTO pro_payments(id,account_id) VALUES($1,NULL)',[p.metadata.order])
    expected++
    returned+=Math.round(Number(p.refunded_amount?.value??0)*100)
  }
  assert.ok(expected>0)
  const service=billing(pool,'http://localhost',gateway)
  for(let n=0;n<2;n++){
    const result=await service.scan()
    assert.equal(result.ok,true)
    assert.equal((await pool.query("SELECT FROM pro_payments WHERE status='succeeded'")).rowCount,expected)
    const {rows:[r]}=await pool.query("SELECT count(*)::int AS refunds,sum(cents)::int AS cents FROM pro_refunds WHERE status='succeeded'")
    assert.equal(r.cents??0,returned)
    t.diagnostic(JSON.stringify({expected,...r}))
    const {rows:[sample]}=await pool.query(`SELECT r.provider_id AS id,p.provider_id AS payment_id
      FROM pro_refunds r JOIN pro_payments p ON p.id=r.order_id WHERE r.status='succeeded' ORDER BY r.provider_id LIMIT 1`)
    if(sample) {
      const delivery={event:'refund.succeeded',object:sample}
      await service.webhook(delivery)
      await service.webhook(delivery)
      const {rows:[entry]}=await pool.query("SELECT * FROM billing_events WHERE event='refund.succeeded'")
      assert.equal(entry.state,'done')
      assert.equal(entry.attempts,1)
      assert.equal(entry.deliveries,(n+1)*2)
    }
  }
})

test('subscription mail survives retries, combines early refunds and respects current access',
  {skip:!process.env.BILLING_TEST_URL},async t=>{
  const pool=await fixture(t)
  const account=randomUUID(),order=randomUUID()
  await pool.query("INSERT INTO cabinet_accounts(id,email) VALUES ($1,'notice@example.org')",[account])
  await pool.query("INSERT INTO pro_payments(id,account_id,provider_id) VALUES($1,$2,'testpay')",[order,account])
  const amount={value:'490.00',currency:'RUB'}
  const payment={id:'testpay',metadata:{order},amount,status:'succeeded',test:true,paid:true,refunded_amount:{...amount,value:'0.00'}}
  let fail=true
  const sent:string[]=[]
  const service=billing(pool,'http://localhost',async()=>payment,async(email,n)=>{
    assert.equal(email,'notice@example.org')
    if(fail)throw Error('offline')
    sent.push(n.kind+' '+n.cents)
  })
  const sync=()=>service.sync(account,order)
  const tick=()=>Promise.all([service.tick(),service.tick()])
  await Promise.all([sync(),sync()])
  await tick()
  assert.equal((await pool.query('SELECT attempts FROM subscription_mail')).rows[0].attempts,1)
  await pool.query('UPDATE subscription_mail SET retry_at=now()')
  fail=false
  await tick()
  assert.deepEqual(sent,['activated 49000'])
  payment.refunded_amount.value='100.00'
  await sync()
  await tick()
  await pool.query("UPDATE pro_payments SET end_on_refund=true,refund_target=49000,refund_started_at=now()")
  await pool.query("INSERT INTO pro_refunds(id,order_id,cents,status,actor,terminate) VALUES($1,$2,39000,'succeeded','admin',true)",[randomUUID(),order])
  payment.refunded_amount.value='490.00'
  await sync()
  await sync()
  await tick()
  assert.deepEqual(sent,['activated 49000','partial 10000','ended 39000'])
  const second=randomUUID()
  await pool.query("INSERT INTO pro_payments(id,account_id,status,paid_at) VALUES($1,$2,'succeeded',now())",[second,account])
  async function deadline(interval:string){
    await pool.query('UPDATE cabinet_accounts SET is_pro=true,pro_expires_at=now()+$1::interval',[interval])
    await pool.query('UPDATE pro_payments SET granted_until=(SELECT pro_expires_at FROM cabinet_accounts) WHERE id=$1',[second])
  }
  fail=true
  await deadline('2 days')
  await tick()
  fail=false
  await deadline('1 year')
  await pool.query("UPDATE subscription_mail SET retry_at=now() WHERE state='queued'")
  await tick()
  assert.equal(sent.length,3)
  await deadline('1 day')
  await tick()
  await tick()
  await deadline('-0.001 seconds')
  await tick()
  await tick()
  assert.deepEqual(sent.slice(3),['expiring 49000','expired 49000'])
  payment.id='other'
  payment.metadata.order=second
  await pool.query("UPDATE pro_payments SET provider_id='other' WHERE id=$1",[second])
  await service.sync(account,second)
  await tick()
  assert.equal(sent.at(-1),'full 49000')
})
