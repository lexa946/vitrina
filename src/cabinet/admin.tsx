import { useEffect, useState } from 'react'
import { api, ApiError, type Credentials } from './api'
import { CabinetIcon } from './visual'
import { templates } from '../templates/templates'
import type { AdminReport } from './admin-report'
import './admin.css'

const num = (n: number) => n.toLocaleString('ru-RU', { maximumFractionDigits: 1 })
const pct = (n: number, d: number) => d ? num(100 * n / d) + '%' : '—'
const time = (n: number | null) => n == null ? '—' : n < 60 ? num(n) + ' с' : num(n / 60) + ' мин'
const periods = [1, 7, 30]

export function Admin({ auth }: { auth: Credentials }) {
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const initial = Number(new URLSearchParams(location.search).get('days'))
  const [days, setDays] = useState(periods.includes(initial) ? initial : 7)
  const [reload, setReload] = useState(0)
  const [report, setReport] = useState<AdminReport>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setLoading(true)
    setError('')
    void api<AdminReport>('/admin/overview?days=' + days, { signal }, auth).then(data => {
      if (!signal.aborted) setReport(data)
    }).catch(reason => {
      if (signal.aborted) return
      setReport(undefined)
      if (reason instanceof ApiError && reason.status === 404) { location.reload(); return }
      setError(reason instanceof ApiError && reason.status === 429
        ? 'Слишком много запросов. Обновите отчёт через минуту.' : 'Не удалось загрузить отчёт. Попробуйте обновить его.')
    }).finally(() => { if (!signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [auth, days, reload])

  return <main className="shell cabinet-list admin-page">
    <form className="admin-subscription" onSubmit={async event => {
      event.preventDefault()
      if (saving) return
      const data = new FormData(event.currentTarget)
      const email = String(data.get('email')).trim()
      const isPro = data.get('plan') === 'pro'
      setSaving(true)
      setMessage('')
      try {
        await api('/admin/subscription', { method: 'PUT', body: { email, isPro } }, auth)
        setMessage(email + (isPro ? ' — PRO подключён' : ' — PRO отключён'))
      } catch (error) {
        setMessage(error instanceof ApiError && error.status === 404 ? 'Аккаунт не найден' : 'Не удалось изменить подписку')
      } finally { setSaving(false) }
    }}>
      <h2>Подписка PRO</h2>
      <input type="email" name="email" required placeholder="Почта пользователя" aria-label="Почта пользователя" />
      <select name="plan" aria-label="Действие"><option value="pro">Назначить PRO</option><option value="free">Снять PRO</option></select>
      <button className="primary" disabled={saving}>Применить</button>
      <span role="status">{message}</span>
    </form>
    <div className="admin-heading">
      <div><h1>Аналитика</h1><p>Период включает сегодня · Московское время</p></div>
      <div className="admin-actions">
        <div role="group" aria-label="Период отчёта">
          {periods.map(n => <button key={n} aria-pressed={days === n} onClick={() => {
            history.replaceState(history.state, '', '/admin?days=' + n)
            setDays(n)
          }}>{n === 1 ? 'Сегодня' : n + ' дней'}</button>)}
        </div>
        <button aria-label="Обновить отчёт" title="Обновить отчёт" disabled={loading} onClick={() => setReload(x => x + 1)}>
          <CabinetIcon name="retry" />
        </button>
      </div>
    </div>
    {error && <p className="alert" role="alert">{error}</p>}
    {report?.days === days ? <Report r={report} /> : !error && <p role="status">Загружаем отчёт…</p>}
  </main>
}

function Row({ label, value }: { label: string; value: string | number }) {
  return <div className="admin-row"><span>{label}</span><b>{typeof value === 'number' ? num(value) : value}</b></div>
}

function Bar({ label, value, total }: { label: string; value: number; total: number }) {
  return <div className="admin-bar">
    <Row label={label} value={num(value) + ' · ' + pct(value, total)} />
    <div aria-hidden="true"><span style={{ width: total ? 100 * value / total + '%' : '0%' }} /></div>
  </div>
}

function Report({ r }: { r: AdminReport }) {
  const f = r.funnel
  const hits = (kind: string) => r.events[kind]?.hits ?? 0
  const pricing = r.events.pricing?.users ?? 0
  const ranking = templates.map(t => ({ ...t, count: r.templates?.[t.id] ?? 0 })).sort((a,b) => b.count - a.count)
  const cards = [
    ['Начали серию', pct(r.started, r.visitors), r.started + ' из ' + r.visitors + ' посетителей'],
    ['Дошли до ZIP', pct(r.downloaded, r.created), r.downloaded + ' из ' + r.created + ' серий'],
    ['До первого ZIP', time(r.seconds), 'Медиана ' + time(r.median) + ' · Серий ' + r.ready],
    ['Интерес к PRO', pct(r.interest, pricing), r.interest + ' из ' + pricing + ' на тарифах'],
  ]
  return <>
    {!r.enabled && <p role="status" className="notice">Сбор событий отключён. Проверьте ANALYTICS_SECRET.</p>}
    <section className="admin-metrics" aria-label="Главные показатели">
      {cards.map(([label, value, note]) => <article key={label}>
        <h2>{label}</h2><strong>{value}</strong><p>{note}</p>
      </article>)}
    </section>
    <div className="admin-grid">
      <section><h2>Воронка с главной</h2>
        <Bar label="Главная" value={f.home} total={f.home} />
        <Bar label="Каталог" value={f.catalog} total={f.home} />
        <Bar label="Выбор шаблона" value={f.chosen} total={f.home} />
        <Bar label="Начало импорта" value={f.imports} total={f.home} />
        <p>Потери при переходе в каталог — {f.home-f.catalog}, при выборе шаблона — {f.catalog-f.chosen}, до импорта — {f.chosen-f.imports}.</p>
        <Row label="Запуски демо" value={hits('demo')} />
      </section>
      <section><h2>Серии с исходниками</h2>
        <Bar label="Принят исходник" value={r.created} total={r.created} />
        <Bar label="Редактор" value={r.edited} total={r.created} />
        <Bar label="Предпросмотр" value={r.previewed} total={r.created} />
        <Bar label="Архив готов" value={r.ready} total={r.created} />
        <Bar label="Скачивание начато" value={r.downloaded} total={r.created} />
        <p>Первые 7 суток после загрузки. По новым сериям данные предварительные.</p>
      </section>
      <section><h2>Личный кабинет</h2>
        <Row label="Регистрации" value={r.registrations} />
        <Row label="Активные аккаунты" value={r.active} />
        <Row label="Новые облачные проекты" value={r.projects} />
        <Row label="Повторно открытые серии" value={r.returns} />
        <p>Повторное открытие учитывается через 30 минут или позже.</p>
        <Row label="Проектов сейчас" value={r.live} />
        <Row label="Готовые ресурсы" value={num(r.bytes / 1048576) + ' МиБ'} />
      </section>
      <section><h2>Экспорт и ошибки</h2>
        {Object.entries({ export: 'Попытки экспорта', ready: 'Собрано ZIP', download: 'Запуски скачивания',
          export_error: 'Ошибки экспорта', rejected: 'Неудачные импорты', local_error: 'Ошибки локальной записи',
          cloud_error: 'Ошибки облачной записи' }).map(([key,label]) => <Row key={key} label={label} value={hits(key)} />)}
      </section>
      <section className="admin-wide"><h2>Шаблоны при первом импорте</h2>
        <div className="admin-ranking">{ranking.map(t => <Bar key={t.id} label={t.name} value={t.count} total={r.created} />)}</div>
      </section>
      <section className="admin-wide"><h2>Монетизация</h2>
        <Row label="Посетители тарифов" value={pricing} />
        <Row label="Нажатия «Подключить PRO»" value={hits('pro')} />
        <p>Оплата пока не подключена. Покупки, возвраты и действующие доступы недоступны.</p>
      </section>
    </div>
  </>
}
