import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID,randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import { S3Client } from '@aws-sdk/client-s3'
import { migrate } from '../../src/db'
import { createCabinet } from '../../src/app'
import { receiptService,type SendReceipt } from '../../src/receipts'
import { cookieName,hash } from '../../src/auth'

test('manual receipt, ownership, SMTP retry, correction, cancellation and test isolation',
  {skip:!process.env.BILLING_TEST_URL},async t=>{
  const connectionString=process.env.BILLING_TEST_URL
  const schema='receipts_'+randomUUID().replaceAll('-','')
  const root=new Pool({connectionString})
  await root.query('CREATE SCHEMA '+schema)
  const pool=new Pool({connectionString,options:'-c search_path='+schema})
  const client=new S3Client({})
  const origin='https://example.test'
  let fail=true
  const sent:string[]=[]
  const sendReceipt:SendReceipt=async(email,url,cents)=>{
    if(fail)throw Error('offline')
    sent.push([email,url,cents].join(' '))
  }
  const options={pool,origin,client,bucket:'test',sendReceipt,adminEmails:'admin@example.org',sendCode:async()=>{}}
  const app=createCabinet({...options,gateway:Object.assign(async()=>({}),{mode:'live' as const})})
  const sandbox=createCabinet({...options,gateway:Object.assign(async()=>({}),{mode:'test' as const})})
  t.after(async()=>{
    await app.close();await sandbox.close();client.destroy();await pool.end()
    await root.query('DROP SCHEMA '+schema+' CASCADE')
    await root.end()
  })
  await migrate(pool)
  async function session(email:string){
    const id=randomUUID(),token=randomBytes(32).toString('base64url'),csrf=randomUUID()
    await pool.query('INSERT INTO cabinet_accounts(id,email) VALUES($1,$2)',[id,email])
    await pool.query('INSERT INTO cabinet_sessions(token_hash,account_id,csrf,email_verified) VALUES($1,$2,$3,true)',[hash(token),id,csrf])
    return {origin,cookie:cookieName+'='+token,'x-csrf-token':csrf,'x-skrinpak-account':id}
  }
  const admin=await session('admin@example.org'),buyer=await session('buyer@example.org')
  const id=randomUUID(),url='/api/v1/admin/billing/receipts'
  await pool.query("INSERT INTO pro_payments(id,account_id,status) VALUES($1,$2,'succeeded')",[id,buyer['x-skrinpak-account']])
  const profile=async(headers=buyer)=>(await app.inject({url:'/api/v1/billing',headers})).json().rows
  const queue=async()=>(await app.inject({url,headers:admin})).json().rows[0]
  const link='https://lknpd.nalog.ru/api/v1/receipt/525634569530/testonly01/print'
  const first={id,mode:'live',cents:49000,revision:null,url:link,action:'issue'}
  const post=(payload:object,headers=admin,api=app)=>api.inject({url,method:'POST',headers,payload})
  const checkout=()=>app.inject({url:'/api/v1/billing',headers:buyer,method:'POST',payload:{mode:'live'}})
  await pool.query('UPDATE cabinet_sessions SET email_verified=false WHERE account_id=$1',[buyer['x-skrinpak-account']])
  assert.equal((await checkout()).statusCode,403)
  assert.equal((await app.inject({url:'/api/v1/billing',headers:buyer})).statusCode,403)
  await pool.query('UPDATE cabinet_sessions SET email_verified=true WHERE account_id=$1',[buyer['x-skrinpak-account']])
  assert.equal((await queue()).state,'issue')
  assert.equal((await post(first,buyer)).statusCode,404)
  assert.equal((await post(first,admin,sandbox)).statusCode,409)
  assert.equal((await post({...first,url:link.replace('.ru/','.ru.example.org/')})).statusCode,422)
  assert.equal((await post(first)).statusCode,200)
  assert.equal((await queue()).state,'error')
  assert.equal((await profile())[0].receipt,link)
  assert.deepEqual(await profile(admin),[])
  fail=false
  await pool.query('UPDATE pro_receipts SET retry_at=now()')
  const worker=receiptService(pool,true,sendReceipt)
  await Promise.all([worker.tick(),worker.tick()])
  assert.deepEqual(sent,['buyer@example.org '+link+' 49000'])
  assert.equal((await queue()).state,'sent')
  assert.equal((await post(first)).statusCode,409)
  await pool.query('UPDATE pro_payments SET refunded=100')
  assert.equal((await profile())[0].receipt,undefined)
  const prev=await queue()
  assert.equal(prev.state,'correct')
  const next={...first,revision:prev.revision,cents:39000}
  assert.equal((await post(next)).statusCode,409)
  assert.equal((await post({...next,url:link.replace('01','02')})).statusCode,200)
  assert.equal(sent.length,2)
  await pool.query('UPDATE pro_payments SET refunded=490')
  assert.equal((await profile())[0].receipt,undefined)
  assert.equal((await queue()).state,'cancel')
  assert.equal((await post({id,revision:(await queue()).revision,cents:0,action:'cancel',mode:'live'})).statusCode,200)
  assert.equal((await queue()).state,'closed')
  assert.equal((await queue()).history.length,3)
  assert.equal(sent.length,2)
})
