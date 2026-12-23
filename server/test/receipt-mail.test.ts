import test from 'node:test'
import assert from 'node:assert/strict'
import { createTransport } from 'nodemailer'
import { receiptMailer } from '../src/mailer'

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
  await receiptMailer(transport,'sender@example.org','https://example.org')('buyer@example.org',url,39000,'r1')
  assert.equal(messages.length,1)
  assert.ok(messages[0].includes(url))
  assert.ok(messages[0].includes('https://example.org/account'))
})
