import { useEffect,useState } from 'react'
import { api,ApiError,type Credentials } from './api'

const labels={issue:'Нужен чек',correct:'Корректировка',cancel:'Проверить аннулирование',closed:'Закрыт',sent:'Отправлен',
  error:'Ошибка отправки',queued:'В очереди',waiting:'Ожидаем возврат',marked:'Отмечен'}
type Row={
  id:string; email:string|null; paid_at:string; cents:number; url:string|null; state:keyof typeof labels
  receipt_sent:boolean; revision:string|null; attempts:number|null; retry_at:string|null; provider_id:string|null
  history:{url:string|null;cents:number;created:string;actor:string;sent:string|null}[]
}
type Report={live:boolean;rows:Row[]}
const money=(n:number)=>(n/100).toLocaleString('ru-RU',{style:'currency',currency:'RUB'})
const date=(v:string)=>new Date(v).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})
const path='/admin/billing/receipts'

export function Receipts({auth,reload,refresh}:{auth:Credentials;reload:number;refresh:()=>void}){
  const [data,setData]=useState<Report>()
  const [query,search]=useState('')
  const [status,filter]=useState('')
  const [page,go]=useState(0)
  const [selected,select]=useState<Row>()
  const [link,setLink]=useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [failed,setFailed]=useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    void api<Report>(path,{signal:controller.signal},auth).then(r=>{
      if(!controller.signal.aborted){setData(r);setFailed(false)}
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true)})
    return ()=>controller.abort()
  },[auth,reload])
  function choose(row?:Row){select(row);setLink('');setError('')}
  async function save(row:Row,action:'issue'|'retry'|'cancel'|'mark'){
    setBusy(true)
    setError('')
    try{
      const test=action==='mark'
      await api(test?'/admin/billing/receipt':path,{method:'POST',body:test?{id:row.id}:{
        id:row.id,revision:row.revision,mode:'live',cents:row.cents,action,url:action==='issue'?link.trim():undefined
      }},auth)
      choose()
      refresh()
    }catch(e){
      const code=e instanceof ApiError?e.code:''
      setError(code==='InvalidReceipt'?'Проверьте ссылку из «Мой налог» и ИНН продавца.':
        code==='DuplicateReceipt'?'Эта ссылка уже использована. Проверьте номер чека.':
        code==='ReceiptChanged'?'Заказ изменился. Обновите журнал и проверьте сумму.':'Не удалось сохранить чек. Обновите журнал перед повторной попыткой.')
    }finally{setBusy(false)}
  }
  if(failed)return <p role="alert">Не удалось загрузить чеки. Обновите журнал.</p>
  if(!data)return <p role="status">Загружаем чеки…</p>
  const state=(r:Row)=>data.live?r.state:r.receipt_sent?'marked':'issue'
  const term=query.trim().toLowerCase()
  const rows=data.rows.filter(r=>(!status||state(r)===status)&&[r.email,r.id,r.provider_id].some(v=>v?.toLowerCase().includes(term)))
  const last=Math.max(0,Math.ceil(rows.length/15)-1),current=Math.min(last,page)
  return <section aria-label="Чеки НПД">
    <div className="sync-line"><h2>Чеки НПД · {rows.length}</h2>
      {data.live&&<a href="https://lknpd.nalog.ru/" target="_blank" rel="noreferrer">Открыть «Мой налог» ↗</a>}
    </div>
    {!data.live&&<p>Тестовый магазин. Отметка не создаёт чек в ФНС и не отправляет письмо.</p>}
    <div className="finance-filters">
      <input type="search" aria-label="Поиск чеков" placeholder="Email, ID заказа или платежа" value={query} onChange={e=>{search(e.target.value);go(0)}}/>
      <select aria-label="Статус чека" value={status} onChange={e=>{filter(e.target.value);go(0)}}>
        <option value="">Все статусы</option>
        {Object.entries(labels).filter(([key])=>data.live?key!=='marked':['marked','issue'].includes(key)).map(([key,label])=>
          <option value={key} key={key}>{label} · {data.rows.filter(r=>state(r)===key).length}</option>)}
      </select>
    </div>
    {error&&!selected&&<p role="alert">{error}</p>}
    {!rows.length&&<p>Нет чеков по этим условиям.</p>}
    {rows.slice(current*15,current*15+15).map(r=>{
      const active=selected?.id===r.id
      const correction=r.state==='correct'||r.state==='cancel'
      return <article className="receipt-item" key={r.id}>
        <div className="sync-line">
          <div><b>{r.email||'Удалённый аккаунт'}</b><small>{date(r.paid_at)} · № {r.id.slice(0,8)}</small></div>
          <strong>{money(r.cents)}</strong>
          <span className={'sync-badge sync-'+(r.state==='error'?'error':['closed','sent','marked'].includes(state(r))?'done':'review')}>{labels[state(r)]}</span>
          {data.live?<button className="plain" disabled={busy} onClick={()=>choose(active?undefined:r)}>{active?'Закрыть':'Управление чеком'}</button>
            :!r.receipt_sent&&<button className="plain" disabled={busy} onClick={()=>void save(r,'mark')}>Отметить тестовый чек</button>}
        </div>
        {active&&selected&&<div className="receipt-form">
          <p>Заказ {r.id} · СкринПак PRO на 12 месяцев</p>
          {r.history.map(h=><p key={h.created}>{date(h.created)} · {h.actor} · {h.url?
            <a href={h.url} target="_blank" rel="noreferrer">Чек на {money(h.cents)} ↗</a>:'Аннулирование подтверждено'}
            {h.sent&&' · Отправлен '+date(h.sent)}</p>)}
          {error&&<p role="alert">{error}</p>}
          {r.revision!==selected.revision||r.cents!==selected.cents?<p>Заказ изменился. Закройте форму и откройте заново.</p>:
            r.state==='cancel'?<>
              <p>Полный возврат. Проверьте аннулирование чека в «Мой налог» перед подтверждением.</p>
              <button disabled={busy} onClick={()=>void save(r,'cancel')}>Аннулирование проверено</button>
            </>:!r.email?<p>У аккаунта нет адреса для отправки.</p>:r.state!=='waiting'&&r.state!=='queued'&&<>
              {r.state==='error'&&<div className="sync-line"><span>Попыток · {r.attempts}{r.retry_at&&' · Повтор '+date(r.retry_at)}</span>
                <button className="plain" disabled={busy} onClick={()=>void save(r,'retry')}>Повторить отправку</button></div>}
              <form onSubmit={e=>{e.preventDefault();void save(r,'issue')}}>
                <label>{correction?'Проверьте корректировку в «Мой налог» и вставьте новую ссылку.':r.url?'Заменить чек после исправления в «Мой налог»':'Вставьте ссылку на чек из «Мой налог»'}
                  <input required type="url" aria-label="Ссылка на чек" value={link} placeholder="https://lknpd.nalog.ru/api/v1/receipt/…/print" onChange={e=>setLink(e.target.value)}/>
                </label>
                <label><input required type="checkbox"/> Сверил заказ, получателя {r.email} и сумму чека {money(r.cents)}</label>
                <button className="mark" disabled={busy||!link.trim()}>Сохранить и отправить чек</button>
              </form>
            </>}
        </div>}
      </article>
    })}
    {last>0&&<div className="sync-line"><button disabled={!current} onClick={()=>go(current-1)}>Назад</button>
      {current+1} / {last+1}<button disabled={current===last} onClick={()=>go(current+1)}>Далее</button></div>}
  </section>
}
