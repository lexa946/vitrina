import { useEffect, useState } from 'react'
import { api, type Account, type Credentials } from './api'
import { hasPro, projectLimit } from './contracts'
import { Modal } from './modal'

type User = Account & { createdAt: string; projects: number }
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

  async function change(user: User) {
    if (saving) return
    setSaving(true)
    notify('')
    try {
      await api('/admin/subscription', { method: 'PUT', body: { email: user.email, isPro: !user.isPro } }, auth)
      notify(user.email + (user.isPro ? ' — PRO отключён' : ' — PRO подключён'))
      refresh(n => n + 1)
    } catch { notify('Не удалось изменить подписку для ' + user.email) }
    finally { setSaving(false); setConfirm(undefined) }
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
              <td>{hasPro(user) ? <strong>PRO</strong> : 'Бесплатный'}</td>
              <td>{user.projects} / {projectLimit(user)}</td>
              <td>{user.isAdmin ? 'Администратор' :
                <button disabled={saving} className={user.isPro ? '' : 'primary'}
                  onClick={() => user.isPro ? setConfirm(user) : void change(user)}>
                  {user.isPro ? 'Снять PRO' : 'Назначить PRO'}
                </button>}</td>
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
    {confirm && <Modal title="Снять PRO?" close={() => { if (!saving) setConfirm(undefined) }}>
      <p>Аккаунт <strong>{confirm.email}</strong> перейдёт на бесплатный тариф. Останется доступ к одному проекту с бесплатным шаблоном. Остальные проекты сохранятся до восстановления PRO.</p>
      <div className="actions cabinet-form-actions">
        <button disabled={saving} onClick={() => setConfirm(undefined)}>Отмена</button>
        <button className="danger" disabled={saving} onClick={() => void change(confirm)}>Снять PRO</button>
      </div>
    </Modal>}
  </>
}
