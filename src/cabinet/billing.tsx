import { useEffect, useState } from 'react'
import { track } from '../analytics'
import { ProfileIcon } from './visual'
import { selectedTemplate } from './pro-intent'
import { canUseTemplate } from './contracts'
import { api, type Card, type Credentials } from './api'

import type { BillingHistory, Payment } from './billing-contracts'
const date = (value:string) => new Date(value).toLocaleDateString('ru-RU',{ timeZone:'Europe/Moscow',day:'numeric',month:'long',year:'numeric' })
const labels = { pending:'Ждём подтверждения', canceled:'Отменён', succeeded:'Оплачен' }

function useBillingHistory(auth: Credentials, checkout: boolean) {
  const [data,setData] = useState<BillingHistory>()
  const [error,setError] = useState('')
  const returning = !checkout && location.search.includes('payment=return')
  useEffect(() => {
    if (data && !selectedTemplate(auth.account.id) && (returning || location.hash === '#subscription'))
      document.getElementById('subscription')?.scrollIntoView({block:'start'})
  },[returning,!!data])
  useEffect(() => {
    const controller = new AbortController()
    let timer:number | undefined
    let tries = 0
    async function load() {
      const result = await api<BillingHistory>('/billing',{signal:controller.signal},auth)
      if (controller.signal.aborted) return
      setData(result)
      if (returning && result.rows[0]?.status === 'pending' && ++tries < 30)
        timer = window.setTimeout(refresh,3000)
      else if (returning && !auth.account.isPro && result.rows[0]?.status === 'succeeded') location.replace('/account')
    }
    function refresh() { void load().catch(() => { if (!controller.signal.aborted) setError('Не удалось загрузить платежи.') }) }
    refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  },[auth,returning])
  return { data, error, setError }
}

export function Checkout({auth}:{auth:Credentials}) {
  const {data,error,setError}=useBillingHistory(auth,true)
  const [busy,setBusy]=useState(false)
  const pending = data?.rows.find(p => p.status === 'pending')
  async function submit() {
    if (busy || !data?.checkoutEnabled) return
    setBusy(true)
    setError('')
    try {
      if (!pending) track('checkout_start')
      const result = await api<{url?:string}>('/billing',{method:'POST',body:{mode:data.mode}},auth)
      if (result.url && new URL(result.url).protocol === 'https:') location.assign(result.url)
      else location.replace('/account?payment=return')
    } catch { setBusy(false); setError('Не удалось выполнить операцию. Обновите страницу и проверьте статус подписки.') }
  }
  useEffect(()=>{
    const reset=()=>setBusy(false)
    window.addEventListener('pageshow',reset)
    return ()=>window.removeEventListener('pageshow',reset)
  },[])
  if (!data) return <span className="payment-note" role="status">{error || 'Проверяем доступность оплаты…'}</span>
  if (!data.checkoutEnabled) return <span className="payment-note" role="status">Приём платежей временно приостановлен.</span>
  return <>
    <button type="button" className="connect" disabled={busy} onClick={()=>void submit()}>
      {busy?'Переходим в ЮKassa…':pending?'Продолжить оплату':'Оплатить 490 ₽'}
    </button>
    <span className="payment-note">{data.mode==='test'?'Тестовая ЮKassa · Используйте тестовую карту. Деньги не списываются.':'Разовый платёж через ЮKassa, без автопродления.'}</span>
    {error && <span className="payment-note" role="alert">{error}</span>}
  </>
}

export function Billing({auth}:{auth:Credentials}) {
  const {data,error}=useBillingHistory(auth,false)
  const account = auth.account
  const [fallback, setFallback] = useState<string | null>()
  const expires = !account.isAdmin && account.isPro && account.proExpiresAt
  useEffect(() => {
    if (!expires) return
    const controller = new AbortController()
    void api<{projects: Card[]}>('/projects', {signal: controller.signal}, auth).then(({projects}) => {
      if (!controller.signal.aborted) setFallback(projects.find(p => canUseTemplate(p.template.id))?.projectName ?? null)
    }).catch(() => {})
    return () => controller.abort()
  }, [auth, expires])
  return <section className="account-billing">
    <h2>Подписка и платежи</h2>
    {(account.isAdmin || account.isPro) && <div className="billing-plan">
      <div className="billing-current">
        <b>PRO</b>
        <div><strong>{account.isAdmin?'Доступ администратора':expires
          ? <>Действует до <time dateTime={expires}>{date(expires)}</time></>
          :'Доступ бессрочно'}</strong>
          {expires && <p>Без автопродления</p>}
        </div>
      </div>
      {expires && <details>
        <summary>Что будет с проектами после окончания PRO?<ProfileIcon name="down"/></summary>
        <p>Все проекты сохранятся. {fallback === null
      ? 'Вы сможете создать новый бесплатный проект.'
      : <>Для редактирования останется последний изменённый проект на бесплатном шаблоне{fallback && ' «' + fallback + '»'}.</>}
      {' '}Остальные можно будет удалить или открыть после возобновления PRO.</p>
      </details>}
    </div>}
    {data && <History rows={data.rows} />}
    {!data && !error && <p role="status">Загружаем платежи…</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}

function History({rows}:{rows:Payment[]}) {
  return <><h3>История покупок</h3>
    {!rows.length ? <p>Покупок пока нет</p> : <ul className="billing-purchases">
      {rows.map(p => {
        const refund=Number(p.refunded)
        const state=refund===490?'full':refund>0?'partial':p.status
        return <li key={p.id}>
          <div className="billing-product"><ProfileIcon name="cards"/>
            <div><strong>PRO · 12 месяцев</strong><time dateTime={p.created_at}>{date(p.created_at)}</time>
              {p.receipt&&<a className="billing-receipt" href={p.receipt} target="_blank" rel="noopener noreferrer">Открыть чек ↗</a>}
            </div>
          </div>
          <span className={'billing-state '+state}>{state==='full'?'Возвращён':state==='partial'?'Частичный возврат':labels[p.status]}</span>
          <div className="billing-price"><strong>490 ₽</strong>
            {refund>0 && <small>Возврат {refund.toLocaleString('ru-RU')} ₽</small>}
          </div>
        </li>
      })}
    </ul>}
  </>
}
