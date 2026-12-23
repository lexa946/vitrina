import { readFileSync } from 'node:fs'
import { createTransport } from 'nodemailer'
import { z } from 'zod'

const receiptTemplate = readFileSync(new URL('./receipt-email.html', import.meta.url), 'utf8')
const template = readFileSync(new URL('./login-email.html', import.meta.url), 'utf8')
export type SendCode = (email: string, code: string) => Promise<void>

export function loginMailer(env: NodeJS.ProcessEnv, origin: string): SendCode | undefined {
  return mailers(env,origin).sendCode
}

export function mailers(env:NodeJS.ProcessEnv,origin:string): {
  sendReceipt?:import('./receipts').SendReceipt
  sendCode?:SendCode; remind?:(email:string,end:Date)=>Promise<void>
} {
  if (env.CABINET_TEST_AUTH === '1') {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname)) {
      throw Error('Test codes require a local origin')
    }
    return {}
  }
  const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass, SMTP_FROM: from } = env
  const port = Number(env.SMTP_PORT || 587)
  if (!host || !user || !pass || !z.email().safeParse(from).success ||
      !Number.isInteger(port) || port < 1 || port > 65535) {
    console.warn('Login email unavailable. Check SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM.')
    return {sendCode:async () => { throw Error('SMTP unavailable') }}
  }
  const transport = createTransport({
    host, port, secure: port === 465, requireTLS: true, auth: { user, pass },
    connectionTimeout: 5000, greetingTimeout: 5000, socketTimeout: 10000,
  })
  const sendCode:SendCode = async (email, code) => {
    await transport.sendMail({
      from: { name: 'СкринПак', address: from! }, to: email,
      subject: 'Код для входа в СкринПак',
      text: `Ваш код для входа в СкринПак: ${code}. Введите код на сайте в течение 10 минут.\n\nНикому не сообщайте код. Если вы не запрашивали его, просто удалите письмо.`,
      html: template.replace('{{code}}', code),
    })
  }
  return { sendCode, sendReceipt:receiptMailer(transport,from!,origin,env.VITE_SUPPORT_EMAIL), remind:async (email,end) => {
    const when = end.toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})
    await transport.sendMail({
      from:{name:'СкринПак',address:from!},to:email,subject:'Подписка СкринПак PRO',
      text:(env.YOOKASSA_MODE==='live'?'Доступ':'Тестовый доступ')+' PRO заканчивается '+when+' МСК. '+
        'Настройки подписки — '+origin+'/account'
    })
  }}
}

export function receiptMailer(transport:Pick<import('nodemailer').Transporter,'sendMail'>,from:string,origin:string,supportEmail?:string):import('./receipts').SendReceipt {
  const support=z.email().safeParse(supportEmail?.trim()).data??'help@skrinpak.ru'
  return async(email,url,cents,id)=>{
    const amount=(cents/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'})
    const values:Record<string,string>={amount,url,profile:origin+'/account',support}
    const html=receiptTemplate.replace(/{{(\w+)}}/g,(_,key:string)=>values[key]
      .replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;'))
    await transport.sendMail({
      html,replyTo:support,
      from:{name:'СкринПак',address:from},to:email,messageId:'<receipt-'+id+'@'+from.split('@')[1]+'>',
      subject:'Чек за подписку СкринПак PRO · '+amount,
      text:'Чек «Мой налог» за подписку СкринПак PRO на 12 месяцев. Сумма чека — '+amount+
        '.\n\nОткрыть чек на сайте ФНС\n'+url+'\n\nИстория покупок в профиле\n'+origin+'/account\n\nВопросы по чеку? Напишите нам на '+support
    })
  }
}
