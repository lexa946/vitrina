import { Receipts } from './receipts'
import { useEffect, useState } from 'react'
import { api, type Credentials } from './api'
import type { BillingReport, PaymentSettings } from './billing-contracts'
import './finance.css'

const kinds={payment:'Оплата PRO',refund:'Возврат',termination:'Досрочное прекращение PRO'}
const states={pending:'В обработке',succeeded:'Выполнено',canceled:'Отменено',rejected:'Отклонено'}
type Entry={
  id:string; order_id:string; payment_id:string|null; refund_id:string|null
  occurred:string; requested:string; kind:keyof typeof kinds; status:keyof typeof states
  cents:number; reason:string|null; actor:string|null; email:string|null; refunded:string
  quote:BillingReport['rows'][number]['quote']
}
type Ledger=PaymentSettings & {total:number;income:number;returned:number;rows:Entry[]}
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'})
const date=(v:string)=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})
const empty={q:'',kind:'',status:'',from:'',to:''}

export function Finance({auth}:{auth:Credentials}) {
  const [tab,setTab]=useState<'operations'|'events'|'receipts'>('operations')
  const events=tab==='events'
  const [filters,setFilters]=useState(empty)
  const [page,setPage]=useState(1)
  const [reload,refresh]=useState(0)
  const [data,setData]=useState<Ledger>()
  const [error,setError]=useState('')
  const invalid=!!filters.to && filters.from>filters.to
  function filter(change:Partial<typeof empty>){
    setPage(1)
    setFilters({...filters,...change})
  }
  useEffect(()=>{
    setError('')
    setData(undefined)
    if(invalid) return
    const controller=new AbortController()
    const {signal}=controller
    const params=new URLSearchParams({page:String(page)})
    for(const [key,value] of Object.entries(filters)) if(value) params.set(key,value)
    const timer=setTimeout(()=>{
      void api<Ledger>('/admin/billing/ledger?'+params,{signal},auth)
        .then(result=>{if(!signal.aborted)setData(result)})
        .catch(()=>{if(!signal.aborted)setError('Не удалось загрузить журнал. Повторите запрос.')})
    },220)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[filters,page,reload,auth,invalid])
  return <section className="finance">
    <header className="admin-heading"><div><h1>Финансы</h1><p>{data && (data.mode==='live'?'Боевой магазин · ':'Тестовый магазин · ')}Московское время</p></div>
      <button className="plain" onClick={()=>refresh(n=>n+1)}>Обновить журнал</button></header>
    <div className="finance-switch" role="group" aria-label="Раздел финансов">
      <button className="plain" aria-pressed={tab==='operations'} onClick={()=>setTab('operations')}>Операции</button>
      <button className="plain" aria-pressed={tab==='receipts'} onClick={()=>setTab('receipts')}>Чеки</button>
      <button className="plain" aria-pressed={events} onClick={()=>setTab('events')}>Уведомления и сверки</button>
    </div>
    {tab==='receipts'?<Receipts auth={auth} reload={reload} refresh={()=>refresh(n=>n+1)}/>:<SyncPanel events={events} open={()=>setTab('events')} auth={auth} reload={reload} refresh={()=>refresh(n=>n+1)}/>}
    {tab==='operations'&&<><div className="finance-filters">
      <input type="search" aria-label="Поиск операций" maxLength={200} placeholder="Email, ID или причина" value={filters.q} onChange={e=>filter({q:e.target.value})}/>
      <select aria-label="Тип операции" value={filters.kind} onChange={e=>filter({kind:e.target.value})}>
        <option value="">Все операции</option>{Object.entries(kinds).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
      <select aria-label="Статус операции" value={filters.status} onChange={e=>filter({status:e.target.value})}>
        <option value="">Все статусы</option>{Object.entries(states).map(([v,label])=><option key={v} value={v}>{label}</option>)}</select>
      <label>С <input type="date" value={filters.from} onChange={e=>filter({from:e.target.value})}/></label>
      <label>По <input type="date" value={filters.to} onChange={e=>filter({to:e.target.value})}/></label>
      <button className="plain" onClick={()=>filter(empty)}>Сбросить</button>
    </div>
    {invalid ? <p role="alert">Начальная дата позже конечной.</p> : error ? <p role="alert">{error}</p> : !data ? <p role="status">Загружаем журнал…</p> : <>
      <div className="finance-totals">{[['Поступления',data.income],['Возвраты',data.returned],['До вычета комиссии',data.income-data.returned]].map(([label,n])=>
        <div key={label}>{label}<strong>{money(Number(n))}</strong></div>)}</div>
      <p>Итоги по выполненным операциям с учётом фильтров</p>
      <h2>Журнал операций · {data.total}</h2>
      {!data.rows.length && <p>Операций по этим условиям нет.</p>}
      {data.rows.map(r=><details key={r.id} className="finance-entry">
        <summary><span><b>{kinds[r.kind]}</b><small>{date(r.occurred)}</small></span>
          <span>{r.email||'Удалённый аккаунт'}</span><span>{states[r.status]}</span>
          <strong>{r.cents ? (r.kind==='payment'?'+':'−') : ''}{money(r.cents)}</strong></summary>
        <div className="finance-body">
          <dl>{[
            ['Заказ',r.order_id],['Платёж ЮKassa',r.payment_id],['Возврат ЮKassa',r.refund_id],
            ['Запрос',date(r.requested)],['Инициатор',r.kind==='payment'?'Покупатель':r.actor||'Неизвестен'],
            ['Причина',r.kind==='payment'?null:r.reason||'Не записана'],
            ['Всего возвращено по заказу',money(Math.round(Number(r.refunded)*100))]
          ].map(([label,v])=>v && <div key={label}><dt>{label}</dt><dd>{v}</dd></div>)}</dl>
          <button className="plain" onClick={()=>filter({...empty,q:r.order_id})}>Все операции заказа</button>
          <a href={'#payments/'+r.order_id}>Открыть заказ →</a>
        </div>
      </details>)}
      {data.total>20 && <div className="finance-filters"><button disabled={page===1} onClick={()=>setPage(page-1)}>Назад</button>
        {page} / {Math.ceil(data.total/20)}<button disabled={page*20>=data.total} onClick={()=>setPage(page+1)}>Далее</button></div>}
    </>}
    </>}
  </section>
}

const eventNames={'payment.succeeded':'Оплата','payment.canceled':'Отмена платежа','refund.succeeded':'Возврат',scan:'Сверка'}
const outcomes={pending:'В очереди',done:'Обработано',review:'Нужна проверка',error:'Ошибка'}
const reasons={stalled:'Возврат ожидает подтверждения более 23 часов',mismatch:'Суммы возвратов не совпадают',unknown:'Нет локального заказа',missing:'Нет ID платежа',unconfirmed:'Событие не подтверждено',unavailable:'Не удалось проверить операцию'}
type SyncReport={
  successful_at:string|null; started_at:string|null; finished_at:string|null; failed:boolean
  payments:number; refunds:number; pending:number; errors:number; review:number; total:number; found:number
  rows:{id:string;updated_at:string;event:keyof typeof eventNames;object_id:string;payment_id:string
    deliveries:number;attempts:number;state:keyof typeof outcomes;detail:keyof typeof reasons|null;retry_at:string|null}[]
} & Pick<PaymentSettings,'enabled'|'mode'>

const allEvents={q:'',event:'',state:''}
function SyncPanel({auth,reload,refresh,events,open}:{auth:Credentials;reload:number;refresh:()=>void;events:boolean;open:()=>void}) {
  const [filters,setFilters]=useState(allEvents)
  function filter(values:Partial<typeof allEvents>){
    setFilters(current=>({...current,...values}))
    setPage(1)
  }
  const [report,setReport]=useState<SyncReport>()
  const [page,setPage]=useState(1)
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  const [error,setError]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    const {signal}=controller
    let timer:number|undefined
    async function read(){
      try {
        const params=new URLSearchParams({...filters,page:String(page)})
        const data=await api<SyncReport>('/admin/billing/sync?'+params,{signal},auth)
        if(signal.aborted)return
        setReport(data)
        setError(false)
        if(data.started_at&&!data.finished_at)timer=window.setTimeout(read,3000)
      } catch {if(!signal.aborted)setError(true)}
    }
    timer=window.setTimeout(read,filters.q?220:0)
    return ()=>{controller.abort();clearTimeout(timer)}
  },[auth,reload,page,filters])
  async function run(){
    setBusy(true)
    setMessage('')
    try {
      const result=await api<{ok:boolean}>('/admin/billing/sync',{method:'POST',body:{mode:report?.mode}},auth)
      setMessage(result.ok?'Сверка завершена.':'Часть операций не удалось проверить.')
      setPage(1)
    } catch {setMessage('Не удалось подтвердить завершение сверки. Проверьте её статус.')}
    finally {setBusy(false);refresh()}
  }
  if(error&&!report)return <p role="alert">Статус сверки недоступен. Обновите журнал.</p>
  if(!report)return null
  const running=busy||!!report.started_at&&!report.finished_at
  return <><section className="sync-panel" aria-label="Сверка с ЮKassa">
    <div className="sync-line">
      <div><strong>Сверка с ЮKassa</strong>
        <small>{!report.enabled?'Магазин не подключён':report.successful_at?'Последняя успешная сверка · '+date(report.successful_at):'Успешных сверок пока нет'}</small>
      </div>
      <button className="mark" disabled={running||!report.enabled} onClick={()=>void run()}>{running?'Идёт сверка…':'Синхронизировать'}</button>
    </div>
    <div className="sync-line sync-counts">
      <span>На проверке <b>{report.pending}</b></span>
      <button className="plain" onClick={()=>{filter({...allEvents,state:'review'});open()}}>Расхождения <b>{report.review}</b></button>
      <button className="plain" onClick={()=>{filter({...allEvents,state:'error'});open()}}>Ошибки <b>{report.errors}</b></button>
      {report.finished_at&&!report.failed&&<span>В ЮKassa · платежей {report.payments}, возвратов {report.refunds}</span>}
    </div>
    {report.failed&&<p role="alert">Последняя сверка завершилась с ошибкой. Повторите её.</p>}
    {message&&<p role="status">{message}</p>}
    {error&&<p role="alert">Не удалось обновить журнал. Показаны предыдущие данные.</p>}
  </section>
  {events&&<section aria-label="Журнал уведомлений и сверок">
    <div className="finance-filters">
      <input type="search" aria-label="Поиск по ID платежа или возврата" placeholder="ID платежа или возврата" maxLength={100}
        value={filters.q} onChange={e=>filter({q:e.target.value})}/>
      <select aria-label="Тип события" value={filters.event} onChange={e=>filter({event:e.target.value})}>
        <option value="">Все события</option><option value="webhook">Только Webhook</option>
        {Object.entries(eventNames).map(([v,label])=><option key={v} value={v}>{label}</option>)}
      </select>
      <select aria-label="Результат обработки" value={filters.state} onChange={e=>filter({state:e.target.value})}>
        <option value="">Все статусы</option>
        {Object.entries(outcomes).map(([v,label])=><option key={v} value={v}>{label}</option>)}
        <option value="unknown">Нет локального заказа</option>
      </select>
      <button className="plain" onClick={()=>filter(allEvents)}>Сбросить</button>
    </div>
    <div className="sync-list">
      <div className="sync-line sync-caption"><strong>Журнал событий</strong><span>Найдено {report.found} из {report.total}</span></div>
      <div className="sync-grid sync-labels"><span>Событие</span><span>Идентификаторы ЮKassa</span><span>Результат</span></div>
      {!report.rows.length&&<p className="sync-caption">{report.total?'Нет событий по этим условиям.':'Событий пока нет.'}</p>}
      {report.rows.map(r=><div className="sync-grid sync-row" key={r.id}>
        <div><b>{eventNames[r.event]}</b><small>{date(r.updated_at)}</small></div>
        <div className="sync-ids"><span>Платёж</span><code>{r.payment_id}</code>
          {r.object_id!==r.payment_id&&<><span>Возврат</span><code>{r.object_id}</code></>}</div>
        <div><b className={'sync-badge sync-'+r.state}>{outcomes[r.state]}</b>{r.detail&&<small>{reasons[r.detail]}</small>}
          {r.event!=='scan'&&<small>Попыток · {r.attempts} · Повторов · {r.deliveries-1}</small>}
          {r.retry_at&&<small>Следующая проверка · {date(r.retry_at)}</small>}
        </div>
      </div>)}
      {report.found>10&&<div className="sync-line sync-caption">
        <button className="plain" disabled={page===1} onClick={()=>setPage(page-1)}>Назад</button>
        {page} / {Math.ceil(report.found/10)}
        <button className="plain" disabled={page*10>=report.found} onClick={()=>setPage(page+1)}>Далее</button>
      </div>}
    </div>
  </section>}
  </>
}
