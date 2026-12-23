import { Fragment, useEffect, useRef, useState } from 'react'
import { api, type Credentials } from './api'
import type { BillingReport } from './billing-contracts'
import './payments.css'

type Order=BillingReport['rows'][number]
const states={paid:'Оплачен',partial:'Частичный возврат',full:'Возвращён',pending:'Ожидает оплаты',canceled:'Отменён',processing:'Возврат в обработке'}
function status(p:Order):keyof typeof states {
  if(p.status!=='succeeded') return p.status
  if(p.refund_pending) return 'processing'
  return Number(p.refunded)===490?'full':Number(p.refunded)>0?'partial':'paid'
}
const money=(value:number)=>value.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽'
const date=(v:string)=>new Date(v).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',year:'numeric'})
const receipt=(p:Order)=>p.status!=='succeeded'?'—':p.receipt_sent?'✓ Отмечен':'Без отметки'

export function Payments({auth,order=''}:{auth:Credentials;order?:string}) {
  const [data,setData]=useState<BillingReport>()
  const [error,setError]=useState('')
  const [query,search]=useState(order)
  const [opened,open]=useState(order)
  const [filter,setFilter]=useState('')
  const [checks,setChecks]=useState('')
  const [days,period]=useState(0)
  const [page,go]=useState(0)
  const [reload,refresh]=useState(0)
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    setError('')
    void api<BillingReport>('/admin/billing?days='+days,{signal},auth)
      .then(result=>{if(!signal.aborted)setData(result)})
      .catch(()=>{if(!signal.aborted)setError('Не удалось обновить заказы. Повторите запрос.')})
    return ()=>controller.abort()
  },[auth,days,reload])
  async function check(id:string) {
    setBusy(true)
    setNotice('')
    try {
      const result=await api<{ok:boolean}>('/admin/billing/sync',{method:'POST',body:{id,mode:data?.mode}},auth)
      setNotice(result.ok?'Заказ проверен в ЮKassa.':'Требуется проверка возврата. Подробности в разделе «Финансы».')
      refresh(n=>n+1)
    } catch {setNotice('Не удалось проверить заказ. Повторите попытку или запустите сверку в разделе «Финансы».')}
    finally {setBusy(false)}
  }
  async function mark(id:string) {
    setBusy(true)
    setError('')
    try {
      await api('/admin/billing/receipt',{method:'POST',body:{id}},auth)
      setData(d=>d && {...d,rows:d.rows.map(p=>p.id===id?{...p,receipt_sent:true}:p)})
    } catch {setError('Не удалось отметить чек. Повторите попытку.')}
    finally {setBusy(false)}
  }
  const submit:Refund=async(id,previous,cents,terminate,reason)=>{
    const result=await api<{ok:boolean}>('/admin/billing/refund',{method:'POST',body:{id,previous,cents,terminate,reason,mode:data?.mode}},auth)
    setNotice(result.ok ? (cents ? 'Заказ № '+id.slice(0,8)+' · Возвращено '+money(cents/100) : 'PRO отключён.') : 'Ожидаем подтверждение ЮKassa. Обновите страницу через минуту.')
    refresh(n=>n+1)
    return result.ok
  }
  function reset(){search('');setFilter('');setChecks('');open('');go(0);setNotice('')}
  const paid=data?.rows.filter(p=>p.status==='succeeded')??[]
  const term=query.trim().toLowerCase().replace(/^№\s*/,'')
  const rows=data?.rows.filter(p=>(!term||[p.id,p.email,p.provider_id].some(v=>v?.toLowerCase().includes(term))) &&
    (!filter||status(p)===filter) && (!checks||p.status==='succeeded'&&p.receipt_sent===(checks==='yes')))??[]
  const last=Math.max(0,Math.ceil(rows.length/20)-1)
  const current=Math.min(page,last)
  return <section className="payments">
    <header className="admin-heading">
      <div className="pay-title"><h1>Платежи</h1>{data && <span>{data.mode==='live'?'Боевой магазин':'Тестовый магазин'}</span>}</div>
      <div className="pay-tools">
        <select aria-label="Период заказов" value={days} onChange={e=>{setData(undefined);period(+e.target.value);reset()}}>
          <option value="0">За всё время</option><option value="1">Сегодня</option><option value="7">7 дней</option><option value="30">30 дней</option>
        </select>
        <button className="plain" onClick={()=>refresh(n=>n+1)}>Обновить</button>
      </div>
    </header>
    {error && <p role="alert">{error}</p>}
    {!data ? !error && <p role="status">Загружаем заказы…</p> : <>
      {!data.enabled && <p role="status">Магазин не подключён. Возвраты недоступны.</p>}
      {data.enabled && !data.checkoutEnabled && <p role="status">Приём новых платежей приостановлен. Возвраты доступны.</p>}
      <div className="pay-summary">
        <div>Активный PRO сейчас<strong>{data.active}</strong></div>
        <div>Оплачено · {paid.length}<strong>{money(paid.length*490)}</strong></div>
        <div>Возвращено<strong>{money(paid.reduce((a,p)=>a+Number(p.refunded),0))}</strong></div>
        <div>Без отметки чека<strong>{paid.filter(p=>!p.receipt_sent).length}</strong></div>
      </div>
      <div className="pay-tools">
        <input type="search" aria-label="Поиск заказов" placeholder="Email, номер заказа или ID платежа" value={query} onChange={e=>{search(e.target.value);go(0)}}/>
        <select aria-label="Статус платежа" value={filter} onChange={e=>{setFilter(e.target.value);go(0)}}>
          <option value="">Все статусы</option>{Object.entries(states).map(([v,s])=><option key={v} value={v}>{s}</option>)}
        </select>
        <select aria-label="Чеки" value={checks} onChange={e=>{setChecks(e.target.value);go(0)}}>
          <option value="">Все чеки</option><option value="no">Без отметки</option><option value="yes">Отмеченные</option>
        </select>
        {(query||filter||checks)&&<button className="plain" onClick={reset}>Сбросить</button>}
      </div>
      {notice && <div role="status" className="pay-notice">{notice}<button className="plain" aria-label="Скрыть уведомление" onClick={()=>setNotice('')}>×</button></div>}
      <div className="pay-list">
        <table aria-label="Заказы"><thead><tr><th>Покупатель / заказ</th><th>Сумма</th><th>Статус</th><th>Чек</th><th aria-label="Подробнее"/></tr></thead>
        <tbody>{rows.slice(current*20,current*20+20).map(p=>{
          const expanded=opened===p.id
          const refunded=Number(p.refunded)
          const state=status(p)
          return <Fragment key={p.id}><tr className={'pay-row'+(expanded?' selected':'')} onClick={()=>open(expanded?'':p.id)}>
            <td><button className="plain" aria-expanded={expanded}>{p.email}</button>
              <small>№ {p.id.slice(0,8)} · {date(p.created_at)}</small></td>
            <td><b>490 ₽</b></td><td><span className={'pay-tag '+state}>{states[state]}</span></td>
            <td>{receipt(p)}</td><td aria-hidden="true">{expanded?'−':'›'}</td>
          </tr>
          {expanded && <tr className="pay-expanded"><td colSpan={5}>
            <div className="pay-card">
            <div className="pay-pair"><strong>Заказ № {p.id.slice(0,8)}</strong><span className={'pay-tag '+state}>{states[state]}</span></div>
            <div className="pay-pair"><span>PRO · 12 месяцев</span><b>{p.ended?'Прекращён досрочно':state==='full'?'Оплата возвращена':p.granted_until?'До '+date(p.granted_until):'—'}</b></div>
            <div className="pay-pair"><span>Оплачено</span><b>{money(p.status==='succeeded'?490:0)}</b></div>
            <div className="pay-pair"><span>Возвращено</span><b>{money(refunded)}</b></div>
            <div className="pay-pair"><span>Доступно к возврату</span><b>{p.refund_pending?'На сверке':money(p.status==='succeeded'?490-refunded:0)}</b></div>
            <details><summary>Идентификаторы заказа и платежа</summary>
              <small>Заказ · {p.id}</small><small>Платёж ЮKassa · {p.provider_id||'—'}</small>
            </details>
            <div className="pay-actions">
              {data.enabled && p.provider_id && <button className="plain" disabled={busy} onClick={()=>void check(p.id)}>Проверить в ЮKassa</button>}
              {p.status==='succeeded' && <>
              {data.mode==='test' && !p.receipt_sent && <button className="mark" disabled={busy} onClick={()=>void mark(p.id)}>Отметить тестовый чек</button>}
              {data.enabled && refunded<490 && !p.refund_pending && <RefundButton key={p.refunded} payment={p} live={data.mode==='live'} submit={submit}/>}
              {p.refund_pending && <span>Ожидаем подтверждение ЮKassa. Обновите страницу через минуту.</span>}
              </>}
            </div>
            </div>
          </td></tr>}
          </Fragment>
        })}</tbody></table>
        {!rows.length && <p role="status">Заказов по этим условиям нет.</p>}
      </div>
      <footer className="pay-tools"><span>Заказов · {rows.length} из {data.rows.length}</span>
        {last>0 && <><button disabled={!current} onClick={()=>go(current-1)}>Назад</button>{current+1} / {last+1}<button disabled={current===last} onClick={()=>go(current+1)}>Далее</button></>}
      </footer>
      <p>Покупка в первые 30 дней · {data.buyers} из {data.registrations} зарегистрированных за период ({data.registrations?Math.round(data.buyers*1000/data.registrations)/10:0} %)</p>
    </>}
  </section>
}

type Refund = (id:string,previous:number,cents:number,terminate:boolean,reason:string)=>Promise<boolean>
function RefundButton({payment,submit,live}:{payment:Order;submit:Refund;live:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null)
  const [reason,setReason]=useState('')
  const [terminate,setTerminate]=useState(false)
  const [value,setValue]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const quote=terminate ? payment.quote : null
  const previous=Math.round(Number(payment.refunded)*100)
  const left=49000-previous
  const cents=quote?.cents ?? (/^\d{1,3}([.,]\d{1,2})?$/.test(value) ? Math.round(Number(value.replace(',','.'))*100) : 0)
  const valid=(terminate ? !!quote : cents>0) && cents<=left
  function start(early:boolean) {
    setTerminate(early)
    setValue('')
    setReason('')
    setError('')
    dialog.current?.showModal()
  }
  async function send() {
    if(!valid || busy || !reason.trim() || error) return
    setBusy(true)
    try {
      await submit(payment.id,previous,cents,terminate,reason.trim())
      dialog.current?.close()
    } catch {
      setError('Возврат не подтверждён. Закройте окно и обновите заказы перед повторной попыткой.')
    } finally {setBusy(false)}
  }
  return <>
    <button className="plain" onClick={()=>start(false)}>Вернуть деньги</button>
    {payment.quote && <button className="plain pay-danger" onClick={()=>start(true)}>Досрочно прекратить PRO</button>}
    <dialog ref={dialog} className="refund-dialog" aria-labelledby="refund-title" onCancel={e=>{if(busy)e.preventDefault()}}>
      <div className="pay-pair"><h2 id="refund-title">{terminate?'Досрочное прекращение PRO':'Возврат денег'}</h2>
        <button disabled={busy} className="plain" aria-label="Закрыть" onClick={()=>dialog.current?.close()}>×</button></div>
      <div className="refund-meta">№ {payment.id.slice(0,8)} · {payment.email}</div>
      {live && <strong>Боевой магазин · Реальные деньги</strong>}
      <div className="refund-totals">
        {quote && <>
          <div className="pay-pair"><span>Использовано суток</span><b>{quote.used} из {quote.total}</b></div>
          <div className="pay-pair"><span>За оставшиеся {quote.total-quote.used} дн.</span><b>{money(quote.unused/100)}</b></div>
        </>}
        {!quote && <div className="pay-pair"><span>Оплачено</span><b>490 ₽</b></div>}
        <div className="pay-pair"><span>Уже возвращено</span><b>{money(previous/100)}</b></div>
        <div className="pay-pair"><span>{quote?'К возврату':'Доступно к возврату'}</span><strong>{money((quote?cents:left)/100)}</strong></div>
      </div>
      {!quote && <><label htmlFor="refund-amount">Сумма возврата, ₽</label>
        <div className="refund-amount"><input id="refund-amount" placeholder="0,00" inputMode="decimal" disabled={busy} value={value} onChange={e=>setValue(e.target.value)}/>
          <button className="plain" disabled={busy} onClick={()=>setValue((left/100).toFixed(2).replace('.',','))}>Вся сумма</button></div></>}
      <div className="refund-hint" aria-live="polite">{!valid ? (value?'Укажите сумму больше нуля в пределах остатка.':'При частичном возврате срок PRO сохранится.') :
        !cents?'Предыдущие возвраты покрывают остаток. PRO отключится сразу.':
        terminate?'После подтверждения ЮKassa доступ PRO отключится.':
        cents===left?'Полный возврат отменит доступ PRO за этот период.':'Срок доступа PRO не изменится.'}</div>
      <label htmlFor="refund-note">Причина возврата</label>
      <textarea id="refund-note" required rows={2} maxLength={500} placeholder="Для внутреннего журнала" disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/>
      {error && <div role="alert">{error}</div>}
      <div className="refund-buttons">
        <button className="plain" disabled={busy} onClick={()=>dialog.current?.close()}>Отмена</button>
        <button className="mark" disabled={!valid||busy||!reason.trim()||!!error} onClick={()=>void send()}>
          {busy?'Проверяем…':!valid?'Подтвердить возврат':!cents?'Отключить PRO': 'Вернуть '+money(cents/100)+(terminate?' и отключить PRO':'')}
        </button>
      </div>
    </dialog>
  </>
}
