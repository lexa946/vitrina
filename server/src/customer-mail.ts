import { readFileSync } from 'node:fs'
import { z } from 'zod'
import type { Notice,SendNotice } from './subscription-mail'
import type { SendReceipt } from './receipts'

const template=readFileSync(new URL('./customer-email.html',import.meta.url),'utf8')
const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'})
const date=(d:Date)=>d.toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})+'\u00a0МСК'
type Row=[string,string,boolean?]
type Message={title:string;intro:string;rows:Row[];button:string;url:string;subject?:string;secondary?:[string,string]}

function subscription(n:Notice,origin:string):Message{
  const profile=origin+'/account'
  const base={url:profile,button:'Открыть профиль'}
  const paid:Row=['Дата оплаты',date(n.occurred)]
  const end=n.deadline?date(n.deadline):'Без ограничения'
  const access:Row=n.active?['PRO действует до',end]:['Доступ PRO','Завершён']
  const returned:Row=['Сумма возврата',money(n.cents),true]
  const when:Row=['Дата возврата',date(n.occurred)]
  switch(n.kind){
    case 'activated':return {...base,title:'Подписка PRO активирована',intro:'Спасибо за покупку! Теперь вам доступны все возможности СкринПак PRO.',
      rows:[paid,access,['Оплачено',money(n.cents),true]]}
    case 'partial':return {...base,title:'Частичный возврат',intro:'Мы вернули часть оплаты за подписку. Срок зачисления зависит от вашего банка.',
      rows:[when,access,returned]}
    case 'full':return {...base,title:'Оплата возвращена полностью',
      intro:'Мы вернули всю сумму за эту подписку. Срок зачисления зависит от вашего банка.',
      rows:n.cents===49000?[when,access,returned]:[when,access,['Последний возврат',money(n.cents)],['Всего возвращено',money(49000),true]]}
    case 'ended':return {...base,title:'Подписка PRO прекращена',
      intro:n.cents?'Мы прекратили подписку досрочно и вернули деньги за оставшиеся дни. Ваши проекты сохранены.':'Мы прекратили подписку досрочно. Оставшуюся сумму мы уже вернули ранее. Ваши проекты сохранены.',
      rows:[['Дата прекращения',date(n.occurred)],access,returned]}
    case 'expiring':return {...base,title:'Подписка скоро закончится',
      intro:'Автоматического списания не будет. После окончания PRO ваши проекты сохранятся.',
      rows:[paid,['Стоимость подписки',money(n.cents)],['PRO действует до',end,true]]}
    case 'expired':return {title:'Срок действия PRO истёк',
      intro:'Ваши проекты сохранены. Чтобы снова работать со всеми проектами, подключите PRO.',
      rows:[paid,['Стоимость подписки',money(n.cents)],['Доступ завершён',end,true]],
      url:origin+'/pricing',button:'Посмотреть тарифы',secondary:[profile,'Открыть профиль']}
  }
}

export function customerMailer(transport:Pick<import('nodemailer').Transporter,'sendMail'>,
  from:string,origin:string,supportEmail:string|undefined,test:boolean){
  const support=z.email().safeParse(supportEmail?.trim()).data??'help@skrinpak.ru'
  async function send(email:string,id:string,m:Message){
    const subject=(test?'[ТЕСТ] ':'')+(m.subject??m.title+' · СкринПак')
    const intro=(test?'Тестовый магазин. Реальных списаний и возвратов нет. ':'')+m.intro
    const values:Record<string,string>={subject,title:m.title,intro,url:m.url,button:m.button,support,badge:test?' · ТЕСТ':''}
    const rows=m.rows.map(([label,value,bold],i)=>`
      <tr><td align="left" style="padding:10px 0 10px 14px;font:14px/1.4 Arial,sans-serif;color:#526058;${i?'border-top:1px dashed #d9e0d4':''}">${escape(label)}</td>
      <td align="right" style="padding:10px 14px 10px 8px;font:${bold?'bold 17px':'14px'}/1.4 Arial,sans-serif;${i?'border-top:1px dashed #d9e0d4':''}">${escape(value)}</td></tr>`).join('')
    const secondary=m.secondary?`<p style="margin:18px 0 0;font:14px/1.5 Arial,sans-serif"><a href="${escape(m.secondary[0])}" style="color:#275b3c">${escape(m.secondary[1])}</a></p>`:''
    const html=template.replace(/{{(\w+)}}/g,(_,key:string)=>key==='rows'?rows:key==='secondary'?secondary:escape(values[key]))
    const text=[m.title,intro,m.rows.map(([label,value])=>label+' — '+value).join('\n'),m.button+'\n'+m.url,
      m.secondary&&m.secondary[1]+'\n'+m.secondary[0],'Поддержка — '+support].filter(Boolean).join('\n\n')
    await transport.sendMail({html,text,subject,to:email,replyTo:support,
      from:{name:'СкринПак',address:from},messageId:'<'+id+'@'+from.split('@')[1]+'>'})
  }
  const notify:SendNotice=(email,n,id)=>send(email,'pro-'+id,subscription(n,origin))
  const sendReceipt:SendReceipt=(email,url,cents,id)=>send(email,'receipt-'+id,{
    subject:'Чек за подписку СкринПак PRO · '+money(cents),title:'Ваш чек готов',intro:'Спасибо, что выбрали СкринПак!',
    rows:[['СкринПак PRO','12 месяцев'],['Сумма чека',money(cents),true]],button:'Открыть чек на сайте ФНС',url,
    secondary:[origin+'/account','История покупок в профиле']})
  return {notify,sendReceipt}
}
