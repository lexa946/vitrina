import { useEffect, useState } from 'react'
import { api, errorText, type Credentials } from './api'
import { hasPro } from './contracts'
import { Modal } from './modal'
import { CabinetIcon } from './visual'
import { Billing } from './billing'
import './account.css'

const support = import.meta.env.VITE_SUPPORT_EMAIL?.trim()

export function PlanLink({ compact = false }: { compact?: boolean }) {
  return <a className={compact ? 'plan-link compact' : 'plan-link'} href="/pricing">
    <div>
      <strong><b>PRO</b> 490 ₽ в год</strong>
      {!compact && <small>Все 12 шаблонов и 10 проектов в облаке</small>}
    </div>
    <em>{compact ? 'О тарифе' : 'Сравнить тарифы'} <CabinetIcon name="arrow-right" /></em>
  </a>
}

export function AccountSettings({ auth, back, logout, deleted, onAuthError }: {
  deleted: () => void
  auth: Credentials
  back: () => void
  logout: () => Promise<void>
  onAuthError: (reason: unknown) => void
}) {
  const [count, setCount] = useState<number>()
  const [retry, setRetry] = useState(0)
  const [failed, setFailed] = useState(false)
  const [dialog, setDialog] = useState<'logout' | 'delete' | 'support'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    setCount(undefined)
    void api<{ projects: number }>('/account', { signal: controller.signal }, auth)
      .then(data => { if (!controller.signal.aborted) setCount(data.projects) })
      .catch(reason => {
        if (!controller.signal.aborted) { setFailed(true); onAuthError(reason) }
      })
    return () => controller.abort()
  }, [auth, retry, onAuthError])

  const [email, setEmail] = useState('')
  const deleting = dialog === 'delete'
  const matches = email.trim() === auth.account.email
  function close() {
    if (!busy) { setDialog(undefined); setEmail(''); setError('') }
  }
  async function confirmAction() {
    if (busy || (deleting && !matches)) return
    setBusy(true)
    setError('')
    try {
      if (deleting) {
        await api('/account', { method: 'DELETE', body: { email: email.trim() } }, auth)
        deleted()
      } else await logout()
    } catch (reason) {
      setBusy(false)
      setError(errorText(reason))
      onAuthError(reason)
    }
  }
  return <main className="account-settings">
    <h1>Настройки аккаунта</h1>
    <dl>
      <div><dt>Email</dt><dd>{auth.account.email}</dd></div>
      <div><dt>Текущий тариф</dt><dd className="account-plan">
        <span>{hasPro(auth.account) ? "PRO" : "Бесплатный"}</span>
      </dd></div>
      <div><dt>Проекты</dt><dd aria-live="polite">{failed
        ? <button className="plain" onClick={() => setRetry(retry + 1)}>Обновить</button>
        : <button className="plain" onClick={back} aria-label="Открыть мои проекты">{count ?? '…'} <CabinetIcon name="arrow-right" /></button>}</dd></div>
    </dl>
    {!hasPro(auth.account) && <PlanLink />}
    <div id="subscription" style={{scrollMarginTop:96}}>
      <Billing auth={auth} />
    </div>
    <section>
      <h2>Управление аккаунтом</h2>
      <div className="account-row">
        <div><strong>Активные сеансы</strong><p>Вы выйдете из аккаунта и на этом устройстве.</p></div>
        <button onClick={() => setDialog('logout')}>Выйти со всех устройств</button>
      </div>
      <div className="account-row">
        <div><strong>Удаление аккаунта</strong><p>Аккаунт и все его проекты будут удалены навсегда.</p></div>
        <button className="account-delete" onClick={() => setDialog('delete')}>Удалить аккаунт</button>
      </div>
    </section>
    <aside>Нужна помощь? {support ? <a href={'mailto:' + support}>Написать в поддержку ↗</a>
      : <button className="plain" onClick={() => setDialog('support')}>Поддержка</button>}</aside>
    {dialog && <Modal title={dialog === 'logout' ? 'Выйти со всех устройств?' : deleting ? 'Удалить аккаунт?' : 'Поддержка'} close={close}>
      <div className="cabinet-form">
        {dialog === 'logout' ? <p>Чтобы продолжить работу, придётся войти заново. Сначала сохраните изменения на всех устройствах.</p>
          : deleting ? <>
            <p>Все проекты, их версии и исходные файлы будут удалены без возможности восстановления. Вы выйдете из аккаунта на всех устройствах.</p>
            <label style={{ overflowWrap: 'anywhere' }}>Для подтверждения введите <strong>{auth.account.email}</strong>
              <input type="email" autoComplete="off" disabled={busy} value={email} onChange={event => setEmail(event.target.value)} />
            </label>
          </> : <p>Адрес поддержки пока не настроен.</p>}
        {error && <p className="alert" role="alert">{error}</p>}
        <div className="actions cabinet-form-actions">
          <button disabled={busy} onClick={close}>{deleting ? 'Отмена' : 'Закрыть'}</button>
          {dialog === 'logout' ? <button className="primary" disabled={busy} onClick={confirmAction}>Выйти со всех устройств</button>
            : deleting && <button className="danger" disabled={busy || !matches}
              onClick={confirmAction}>{busy ? 'Удаляем…' : 'Удалить навсегда'}</button>}
        </div>
      </div>
    </Modal>}
  </main>
}
