import {test} from 'node:test'
import assert from 'node:assert/strict'
import {paymentEnvironment} from '../src/payment-environment'

const origin='https://example.org'
const env={YOOKASSA_MODE:'live',YOOKASSA_LIVE_SHOP_ID:'123',YOOKASSA_LIVE_SECRET:'live_fake',
  SMTP_HOST:'smtp.example.org',SMTP_USER:'mail',SMTP_PASS:'fake',SMTP_FROM:'mail@example.org'}

test('default is test only, missing credentials disable payments',()=>{
  assert.equal(paymentEnvironment({},origin).gateway,undefined)
  assert.equal(paymentEnvironment({...env,YOOKASSA_MODE:undefined},origin).gateway,undefined)
  assert.throws(()=>paymentEnvironment({YOOKASSA_TEST_SHOP_ID:'1'},origin))
  assert.throws(()=>paymentEnvironment({YOOKASSA_MODE:'production'},origin))
  assert.throws(()=>paymentEnvironment({YOOKASSA_TEST_SHOP_ID:'1',YOOKASSA_TEST_SECRET:'live_fake'},origin))
})
test('live mode fails closed and needs an explicit checkout switch',()=>{
  for(const bad of [{YOOKASSA_LIVE_SECRET:'test_fake'},{YOOKASSA_LIVE_SHOP_ID:''},
    {CABINET_TEST_AUTH:'1'},{SMTP_HOST:''},{YOOKASSA_CHECKOUT_ENABLED:'yes'}]){
    assert.throws(()=>paymentEnvironment({...env,...bad},origin))
  }
  for(const url of ['http://example.org','https://localhost:8800'])assert.throws(()=>paymentEnvironment(env,url))
  assert.equal(paymentEnvironment(env,origin).gateway?.paused,true)
  const live=paymentEnvironment({...env,YOOKASSA_CHECKOUT_ENABLED:'1'},origin)
  assert.equal(live.gateway?.mode,'live')
  assert.equal(live.gateway?.paused,false)
})

test('sandbox checkout requires an explicit verified audience except on loopback',()=>{
  const keys={YOOKASSA_TEST_SHOP_ID:'1',YOOKASSA_TEST_SECRET:'test_fake'}
  assert.equal(paymentEnvironment(keys,origin).gateway?.paused,true)
  const allowed={...keys,YOOKASSA_TEST_EMAILS:' qa@example.org ;SECOND@example.org '}
  assert.deepEqual([...paymentEnvironment(allowed,origin).gateway!.testEmails!],['qa@example.org','second@example.org'])
  assert.equal(paymentEnvironment(allowed,'http://example.org').gateway?.paused,true)
  assert.throws(()=>paymentEnvironment({...keys,YOOKASSA_TEST_EMAILS:'*'},origin))
  assert.throws(()=>paymentEnvironment({...keys,CABINET_TEST_AUTH:'1'},origin))
  assert.throws(()=>paymentEnvironment({...keys,CABINET_TEST_AUTH:'1'},'http://localhost:8905'))
  const local=paymentEnvironment({...keys,CABINET_TEST_AUTH:'1',SKRINPAK_BIND_IP:'127.0.0.1'},'http://localhost:8905')
  assert.equal(local.gateway?.paused,false)
  assert.equal(local.gateway?.testEmails,undefined)
})
