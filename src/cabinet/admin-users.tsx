import { useEffect, useState } from 'react'
import { api, type Account, type Credentials } from './api'
import { hasPro, projectLimit } from './contracts'
import { proEnd, type ProTerm } from './pro-term'
import { Modal } from './modal'

type User = Account & { createdAt: string; projects: number }
const presets: [string, ProTerm][] = [
  ['7 дней', { days: 7 }], ['1 месяц', { months: 1 }], ['3 месяца', { months: 3 }],
  ['6 месяцев', { months: 6 }], ['1 год', { months: 12 }], ['Бессрочно', {}],
]
const formatEnd = (value: Date) => value.toLocaleString('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'long', timeStyle: 'short',
}) + ' МСК'

function TermDialog({ user, busy, close, revoke, save }: {
  user: User; busy: boolean; close: () => void; revoke: () => void
  save: (term: ProTerm, extendFrom?: string) => void
}) {
  const [now] = useState(Date.now)
  const [choice, choose] = useState(1)
  const [custom, setCustom] = useState('')
  const until = user.isPro && user.proExpiresAt ? Date.parse(user.proExpiresAt) : 0
  const [extend, setExtend] = useState(until > now)
  const term = choice < 0 ? { days: Number(custom) } : presets[choice][1]
  const valid = choice >= 0 || (Number.isInteger(term.days) && Number(custom) >= 1 && Number(custom) <= 3650)
  const end = valid ? proEnd(extend ? until : now, term) : null
  const action = !user.isPro ? 'Назначить PRO' : extend && end ? 'Продлить PRO' : 'Изменить срок'
  return <Modal title={user.isPro ? 'Управление подпиской' : 'Назначить PRO'} close={() => { if (!busy) close() }}>
    <form className="plan-term" onSubmit={event => {
      event.preventDefault()
      if (valid && !busy) save(term, extend ? user.proExpiresAt ?? undefined : undefined)
    }}>
      <div className="plan-summary">
        <div><strong>{user.email}</strong><b>{user.isPro ? 'PRO' : 'Бесплатный'}</b></div>
        {until > now ? <>
          <p>Действует до {formatEnd(new Date(until))}</p>
          <p>Осталось дней — {Math.ceil((until - now) / 86400000)}</p>
        </> : user.isPro && <p>{until ? 'Срок истёк' : 'Бессрочная подписка'}</p>}
      </div>
      {until > now && <div className="plan-mode">
        <button type="button" aria-pressed={extend} onClick={() => setExtend(true)}>Продлить</button>
        <button type="button" aria-pressed={!extend} onClick={() => setExtend(false)}>Задать заново</button>
      </div>}
      <div className="plan-presets" role="group" aria-label="Срок подписки">
        {presets.map(([label], index) => <button key={label} type="button" aria-pressed={choice === index}
          onClick={() => { choose(index); setCustom('') }}>
          {extend && index < 5 ? '+' : ''}{label}
        </button>)}
      </div>
      <label>Количество дней
        <input type="number" min="1" max="3650" placeholder="Свой срок от 1 до 3650 дней"
          required={choice < 0} value={custom} onChange={event => { choose(-1); setCustom(event.target.value) }} />
      </label>
      <div className="plan-result" aria-live="polite">
        {!valid ? 'Укажите целое число от 1 до 3650' : end ? <>
          {extend ? 'После продления PRO до' : 'PRO до'} <strong>{formatEnd(end)}</strong>
        </> : 'PRO без ограничения срока'}
      </div>
      {user.isPro && <p>Изменение срока вручную отключит автопродление.</p>}
      {!extend && user.isPro && end && <p>Новый срок заменит текущий и начнётся с момента сохранения.</p>}
      <div className="actions cabinet-form-actions">
        {user.isPro && <button type="button" className="plain plan-revoke" disabled={busy} onClick={revoke}>Снять PRO</button>}
        <button type="button" disabled={busy} onClick={close}>Отмена</button>
        <button className="primary" disabled={busy || !valid || (!until && user.isPro && !end)}>{action}</button>
      </div>
    </form>
  </Modal>
}
type Page = { users: User[]; total: number; size: number }
const date = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow' })

export function AdminUsers({ auth }: { auth: Credentials }) {
  const [q, search] = useState('')
  const [plan, filter] = useState('all')
  const [order, sort] = useState('desc')
  const [page, go] = useState(1)
  const [data, setData] = useState<Page>()
  const [reload, refresh] = useState(0)
  const [failed, setFailed] = useState(false)
  const [message, notify] = useState('')
  const [confirm, setConfirm] = useState<User>()
  const [target, setTarget] = useState<User>()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setFailed(false)
    setData(undefined)
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q, plan, order, page: String(page) })
        const result = await api<Page>('/admin/users?' + params, { signal }, auth)
        if (signal.aborted) return
        if (!result.users.length && page > 1) go(page - 1)
        else setData(result)
      } catch { if (!signal.aborted) setFailed(true) }
    }, q ? 300 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [auth, q, plan, order, page, reload])

  async function change(user: User, enable: boolean, term?: ProTerm, extendFrom?: string) {
    if (saving) return
    setSaving(true)
    notify('')
    try {
      await api('/admin/subscription', { method: 'PUT', body: { email: user.email, isPro: enable, ...term, extendFrom } }, auth)
      notify(user.email + (enable ? extendFrom ? ' — PRO продлён' : ' — PRO подключён' : ' — PRO отключён'))
      refresh(n => n + 1)
    } catch { notify('Не удалось изменить подписку для ' + user.email + '. Проверьте текущий тариф.'); refresh(n => n + 1) }
    finally { setSaving(false); setConfirm(undefined); setTarget(undefined) }
  }

  return <>
    <div className="admin-heading"><h1>Пользователи</h1></div>
    <div className="admin-actions user-filters">
      <input type="search" aria-label="Поиск по почте" placeholder="Поиск по почте" maxLength={254}
        value={q} onChange={event => { search(event.target.value); go(1) }} />
      <div role="group" aria-label="Тариф">
        {Object.entries({ all: 'Все', free: 'Бесплатные', pro: 'PRO' }).map(([id, label]) =>
          <button key={id} aria-pressed={plan === id} onClick={() => { filter(id); go(1) }}>{label}</button>)}
      </div>
    </div>
    {message && <p role="status">{message}</p>}
    {failed ? <p role="alert">Не удалось загрузить пользователей. <button onClick={() => refresh(n => n + 1)}>Повторить</button></p>
      : !data ? <p role="status">Загружаем пользователей…</p>
      : !data.total ? <p role="status">Пользователи не найдены</p> : <>
        <div className="user-table">
          <table aria-label="Пользователи">
            <thead><tr><th>Электронная почта</th>
              <th aria-sort={order === 'desc' ? 'descending' : 'ascending'}>
                <button className="plain" onClick={() => { sort(order === 'desc' ? 'asc' : 'desc'); go(1) }}>
                  Регистрация {order === 'desc' ? '↓' : '↑'}
                </button>
              </th><th>Тариф</th><th>Проекты</th><th>Действие</th></tr></thead>
            <tbody>{data.users.map(user => <tr key={user.id}>
              <td>{user.email}</td><td>{date.format(new Date(user.createdAt))}</td>
              <td>{hasPro(user) ? <><strong>PRO</strong>
                <small className="pro-end">{user.proExpiresAt && !user.isAdmin
                  ? 'До ' + new Date(user.proExpiresAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short' }) + ' МСК'
                  : 'Бессрочно'}</small></> : 'Бесплатный'}</td>
              <td>{user.projects} / {projectLimit(user)}</td>
              <td>{user.isAdmin ? 'Администратор' :
                <div className="plan-actions">
                  <button disabled={saving} className="primary"
                    onClick={() => setTarget(user)}>
                    {user.isPro ? user.proExpiresAt ? 'Продлить PRO' : 'Изменить срок' : 'Назначить PRO'}
                  </button>
                  {user.isPro && <button className="revoke-action" disabled={saving} onClick={() => setConfirm(user)}>Снять PRO</button>}
                </div>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="user-pages">
          <p>Всего пользователей — {data.total}</p>
          {data.total > data.size && <>
            <button disabled={page === 1} onClick={() => go(page - 1)}>Назад</button>
            <span>{page} / {Math.ceil(data.total / data.size)}</span>
            <button disabled={page * data.size >= data.total} onClick={() => go(page + 1)}>Далее</button>
          </>}
        </div>
      </>}
    {target && <TermDialog user={target} busy={saving} close={() => setTarget(undefined)}
      revoke={() => { setTarget(undefined); setConfirm(target) }}
      save={(term, extendFrom) => void change(target, true, term, extendFrom)} />}
    {confirm && <Modal title="Снять PRO?" variant="revoke-pro" close={() => { if (!saving) setConfirm(undefined) }}>
      <div className="revoke-account">
        <strong>{confirm.email}</strong>
        <div className="revoke-plans">
          <b>PRO</b><span aria-hidden="true">→</span><span>Бесплатный</span>
        </div>
      </div>
      <div className="revoke-details">
        <strong>Тариф изменится сразу</strong>
        <p>Пользователю будут доступны 3 базовых шаблона и 1 проект в облаке.</p>
        {confirm.projects > 0 && <p className="revoke-storage">
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5zM8.5 12l2.5 2.5 5-5" />
          </svg>
          <span>{confirm.projects === 1
            ? 'Проект сохранится. Если он использует шаблон PRO, открыть его можно будет после возврата подписки.'
            : 'Все проекты сохранятся. Открыть можно будет только последний изменённый проект с базовым шаблоном. Остальные снова станут доступны с PRO.'}</span>
        </p>}
      </div>
      <div className="actions cabinet-form-actions">
        <button disabled={saving} onClick={() => setConfirm(undefined)}>Отмена</button>
        <button className="danger" disabled={saving} onClick={() => void change(confirm, false)}>{saving ? 'Отключаем…' : 'Снять PRO'}</button>
      </div>
    </Modal>}
  </>
}
