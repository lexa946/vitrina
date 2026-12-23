import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransport } from 'nodemailer'
import { mailers } from '../src/mailer'
import { customerMailer } from '../src/customer-mail'

test('receipt email contains link, amount and profile, uses buyer address only',async()=>{
  const transport=createTransport({jsonTransport:true})
  const url='https://lknpd.nalog.ru/api/v1/receipt/525634569530/testonly01/print'
  const messages:string[]=[]
  transport.use('stream',(mail,next)=>{
    messages.push(String(mail.data.text))
    assert.equal(mail.data.to,'buyer@example.org')
    assert.match(String(mail.data.subject),/Чек.*390/)
    assert.equal(mail.data.messageId,'<receipt-r1@example.org>')
    const html=String(mail.data.html)
    assert.ok(html.includes('href="'+url+'"'))
    assert.ok(html.includes('href="https://example.org/account"'))
    assert.match(html,/390,00\s₽/)
    assert.ok(html.includes('mailto:help@skrinpak.ru'))
    assert.equal(mail.data.replyTo,'help@skrinpak.ru')
    assert.ok(!html.includes('{{'))
    next()
  })
  await customerMailer(transport,'sender@example.org','https://example.org',undefined,false).sendReceipt('buyer@example.org',url,39000,'r1')
  assert.equal(messages.length,1)
  assert.ok(messages[0].includes(url))
  assert.ok(messages[0].includes('https://example.org/account'))
})

test('all subscription messages include HTML, plain text, amount, dates, support and a test label',async()=>{
  const transport=createTransport({jsonTransport:true})
  const subjects=new Set<string>()
  transport.use('stream',(mail,next)=>{
    const html=String(mail.data.html),text=String(mail.data.text)
    assert.match(String(mail.data.subject),/^\[ТЕСТ\]/)
    subjects.add(String(mail.data.subject))
    for(const body of [html,text]){
      assert.ok(body.includes('Тестовый магазин'))
      assert.ok(body.includes('МСК'))
      assert.ok(body.includes('₽'))
      assert.ok(body.includes('https://example.org/account'))
      assert.ok(body.includes('help@example.org'))
      assert.doesNotMatch(body,/{{|undefined|NaN/)
    }
    next()
  })
  const sender=customerMailer(transport,'sender@example.org','https://example.org','help@example.org',true)
  for(const kind of ['activated','partial','full','ended','expiring','expired'] as const){
    await sender.notify('buyer@example.org',{kind,cents:kind==='partial'?10000:49000,
      occurred:new Date(),deadline:new Date(),active:kind==='activated'||kind==='partial'||kind==='expiring'},kind)
  }
  assert.equal(subjects.size,6)
})

test('sandbox notifications require opt-in and SMTP, live notifications are automatic',()=>{
  const smtp={SMTP_HOST:'smtp.example.org',SMTP_USER:'mail',SMTP_PASS:'fake',SMTP_FROM:'mail@example.org'}
  const origin='https://example.org'
  assert.equal(mailers(smtp,origin).notify,undefined)
  assert.equal(typeof mailers({...smtp,YOOKASSA_TEST_NOTIFICATIONS:'1'},origin).notify,'function')
  assert.equal(typeof mailers({...smtp,YOOKASSA_MODE:'live'},origin).notify,'function')
  assert.equal(mailers({...smtp,CABINET_TEST_AUTH:'1',YOOKASSA_TEST_NOTIFICATIONS:'1'},'http://localhost').notify,undefined)
})
