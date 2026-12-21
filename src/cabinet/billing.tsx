import { useEffect, useState } from 'react'
import { track } from '../analytics'
import { selectedTemplate } from './pro-intent'
import { canUseTemplate } from './contracts'
import { api, type Card, type Credentials } from './api'

import type { BillingHistory, BillingReport, Payment } from './billing-contracts'
const date = (value:string) => new Date(value).toLocaleDateString('ru-RU',{ timeZone:'Europe/Moscow' })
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

export function Billing({ auth, checkout = false }: { auth: Credentials; checkout?: boolean }) {
  const { data, error, setError } = useBillingHistory(auth, checkout)
  const [busy,setBusy] = useState(false)
  const [consent,setConsent] = useState(false)
  const account = auth.account
  const [fallback, setFallback] = useState<string | null>()
  const expires = !checkout && !account.isAdmin && account.isPro && account.proExpiresAt
  useEffect(() => {
    if (!expires) return
    const controller = new AbortController()
    void api<{projects: Card[]}>('/projects', {signal: controller.signal}, auth).then(({projects}) => {
      if (!controller.signal.aborted) setFallback(projects.find(p => canUseTemplate(p.template.id))?.projectName ?? null)
    }).catch(() => {})
    return () => controller.abort()
  }, [auth, expires])
  const pending = data?.rows.find(p => p.status === 'pending')
  async function submit(cancel:boolean) {
    setBusy(true)
    setError('')
    try {
      if (cancel) {
        await api('/billing/renewal',{method:'DELETE'},auth)
        location.replace('/account')
      } else {
        if (!pending) track('checkout_start')
        const result = await api<{url?:string}>('/billing',{method:'POST',body:{consent:pending?.consent ?? consent}},auth)
        if (result.url && new URL(result.url).protocol === 'https:') location.assign(result.url)
        else location.replace('/account?payment=return')
      }
    } catch { setBusy(false); setError('Не удалось выполнить операцию. Обновите страницу и проверьте статус подписки.') }
  }
  if (!data) return <p role="status">{error || 'Загружаем платежи…'}</p>
  return <section style={{overflowWrap:'anywhere'}}>
    <h2>{checkout ? 'Подписка PRO · 490 ₽ в год' : 'Подписка и платежи'}</h2>
    {checkout && !data.enabled && <p role="status">Тестовая оплата недоступна. На сервере не настроен тестовый магазин ЮKassa.</p>}
    {checkout && account.isAdmin && <p>У администратора уже есть PRO. Для проверки оплаты войдите в обычный аккаунт без PRO.</p>}
    {!account.isAdmin && account.isPro && !account.proExpiresAt && <p>PRO подключён бессрочно.</p>}
    {pending?.recurring && <p role="status">Проверяем платёж за автопродление. Повторно платить не нужно.</p>}
    {account.isPro && account.proExpiresAt && <p>Доступ до {date(account.proExpiresAt)}. Автопродление {data.auto ? 'включено' : 'выключено'}.</p>}
    {expires && <p>После окончания PRO все проекты сохранятся. {fallback === null
      ? 'Вы сможете создать новый бесплатный проект.'
      : <>Для редактирования останется последний изменённый проект с бесплатным шаблоном{fallback && ' «' + fallback + '»'}.</>}
      {' '}Остальные проекты можно будет удалить или открыть после возобновления PRO.</p>}
    {(data.auto || (pending?.consent && !pending.opted_out)) && <button className="plain" disabled={busy} onClick={() => void submit(true)}>Отключить автопродление</button>}
    {checkout && data.enabled && !account.isAdmin && !account.isPro && !pending?.recurring && <div style={{display:'grid',gap:14,justifyItems:'start'}}>
      <p>Перед оплатой ознакомьтесь с <a href="/offer" target="_blank" rel="noopener">офертой</a>, <a href="/offer#refunds" target="_blank" rel="noopener">условиями возврата</a> и <a href="/privacy#payments" target="_blank" rel="noopener">обработкой данных платежа</a>.</p>
      <p>Тестовый режим ЮKassa. Используйте только тестовую карту. Деньги не списываются.</p>
      <label><input type="checkbox" disabled={!!pending || busy} checked={pending ? pending.consent && !pending.opted_out : consent}
        onChange={e => setConsent(e.target.checked)} /> Согласен сохранить способ оплаты и автоматически продлевать PRO за 490 ₽ каждые 12 месяцев. Отключить можно здесь до следующего платежа.</label>
      <button className="primary" disabled={busy} onClick={() => void submit(false)}>{pending ? 'Продолжить оплату' : 'Оплатить 490 ₽'}</button>
    </div>}
    {error && <p role="alert">{error}</p>}
    {!checkout && <History rows={data.rows} />}
  </section>
}

export function AdminBilling({ auth, days }: { auth: Credentials; days: number }) {
  const [data, setData] = useState<BillingReport>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void api<BillingReport>('/admin/billing?days=' + days, { signal }, auth)
      .then(result => { if (!signal.aborted) setData(result) })
      .catch(() => { if (!signal.aborted) setError('Не удалось загрузить платежи.') })
    return () => controller.abort()
  }, [auth, days])
  async function markReceipt(id:string) {
    try {
      await api('/admin/billing/receipt',{method:'POST',body:{id}},auth)
      setData(d => d && {...d,rows:d.rows.map(p => p.id===id ? {...p,receipt_sent:true} : p)})
    } catch { setError('Не удалось сохранить отметку.') }
  }
  if (!data) return <p role="status">{error || 'Загружаем платежи…'}</p>
  const paid = data.rows.filter(p => p.status === 'succeeded')
  const refunds = paid.reduce((sum,p) => sum + Number(p.refunded),0)
  return <section style={{overflowWrap:'anywhere'}}>
    <h2>Тестовые платежи</h2>
    {!data.enabled && <p role="status">Тестовая оплата недоступна. На сервере не настроен тестовый магазин ЮKassa.</p>}
    <p>Активных доступов PRO сейчас — {data.active}. Заказы за период — {data.rows.length},
      оплачено — {paid.length} на {paid.length*490} ₽, возвращено — {refunds} ₽. Покупки в первые 30 дней среди зарегистрированных за период — {data.buyers} из {data.registrations} ({data.registrations ? (100*data.buyers/data.registrations).toFixed(1) : 0}%).</p>
      {error && <p role="alert">{error}</p>}
    <History rows={data.rows} markReceipt={markReceipt} />
  </section>
}

function History({ rows, markReceipt }: {
  rows: (Payment | BillingReport['rows'][number])[]
  markReceipt?: (id: string) => Promise<void>
}) {
  return <><h3>История покупок</h3>
    {!rows.length && <p>Покупок пока нет</p>}
    {rows.map(p => <p key={p.id || p.created_at}>{date(p.created_at)} · {'email' in p && p.email} {p.recurring ? 'Автопродление' : 'PRO'} · 490 ₽ · {labels[p.status]}
      {Number(p.refunded)>0 && ' · Возврат '+p.refunded+' ₽'}
      {markReceipt && 'receipt_sent' in p && p.status==='succeeded' && (p.receipt_sent ? ' · Чек отмечен' :
        <button className="plain" onClick={() => void markReceipt(p.id)}>Отметить тестовый чек</button>)}</p>)}
  </>
}
