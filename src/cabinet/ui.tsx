import { transferMetrics } from '../analytics'
export { NewProject } from './new-project'
import { useEffect, useRef, useState } from 'react'
import { FramePicture } from '../rendering/pictures'
import { loadDraft, pinImport, pinnedSources, readImport, releaseImport, type ImportPin } from '../storage'
import { templateFor } from '../templates/templates'
import { outputCount } from '../model'
import { outputFrames } from '../templates/output-frames'
import { api, ApiError, cabinetOrigin, errorText, stage, type Credentials } from './api'
import { CabinetIcon } from './visual'
import { Modal } from './modal'
import { frameCountLabel } from './projects'
export { Projects } from './projects'

export function RenameProject({ initialName, close, submit }: {
  initialName: string; close: () => void; submit: (name: string) => Promise<void>
}) {
  const [name, setName] = useState(initialName)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  return <Modal title="Переименовать проект" close={busy ? () => {} : close}>
    <form className="cabinet-form" onSubmit={async event => {
      event.preventDefault()
      if (busy || !name.trim()) return
      setBusy(true)
      try { await submit(name.trim()); close() }
      catch (error) { setProblem(errorText(error)) }
      finally { setBusy(false) }
    }}>
      <label>Название проекта<input autoFocus required maxLength={120} value={name} readOnly={busy}
        onChange={event => { setName(event.target.value); setProblem('') }} /></label>
      {problem && <p className="alert" role="alert">{problem}</p>}
      <div className="actions cabinet-form-actions">
        <button type="button" disabled={busy} onClick={close}>Отмена</button>
        <button className="primary" type="submit" disabled={busy || !name.trim()}>Сохранить</button>
      </div>
    </form>
  </Modal>
}

function LoginArrow() {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
}

function LoginClock() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
}

type Challenge = { challengeId: string; resendAfter: number; testCode?: string }
type Verified = Credentials & { testMode: boolean }
export function Login({ onSuccess, close, emailHint = '' }: {
  onSuccess: (auth: Credentials) => void; close: () => void; emailHint?: string
}) {
  const [email, setEmail] = useState(emailHint)
  const emailField = useRef<HTMLInputElement>(null)
  const [emailInvalid, setEmailInvalid] = useState(false)
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState<Challenge>()
  useEffect(() => { if (!challenge) emailField.current?.focus() }, [challenge])
  const [next, setNext] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const [invalid, setInvalid] = useState(false)
  const [cursor, setCursor] = useState(0)
  useEffect(() => {
    if (challenge && !busy) input.current?.focus()
  }, [challenge, busy])
  const timer = Math.max(0, Math.ceil((next - now) / 1000))
  const countingDown = timer > 0
  const lifetime = useRef(new AbortController())
  useEffect(() => {
    const signal = lifetime.current
    return () => signal.abort()
  }, [])
  useEffect(() => {
    if (!countingDown) return
    const tick = window.setInterval(() => setNow(Date.now()), 500)
    return () => window.clearInterval(tick)
  }, [countingDown])
  const mask = email.replace(/^(.)([^@]*)@/, '$1•••@')
  const submit = async (send: boolean, digits = code) => {
    if (busy || (send ? timer > 0 : digits.length !== 6)) return
    setBusy(true)
    setError('')
    const signal = lifetime.current.signal
    try {
      if (send) {
        const issued = await api<Challenge>('/auth/challenges', { method: 'POST', body: { email }, signal })
        setInvalid(false)
        setCursor(0)
        setChallenge(issued)
        setNow(Date.now())
        setNext(Date.now() + issued.resendAfter * 1000)
        setCode('')
      } else if (challenge) {
        const auth = await api<Verified>('/auth/verify', { method: 'POST', body: { challengeId: challenge.challengeId, code: digits }, signal })
        if (!signal.aborted) onSuccess(auth)
      }
    } catch (reason) {
      if (signal.aborted) return
      if (reason instanceof ApiError && reason.message === 'InvalidEmail') {
        setEmailInvalid(true)
        emailField.current?.focus()
      }
      if (reason instanceof ApiError && reason.message === 'InvalidOrExpiredCode') {
        setInvalid(true)
        setCode('')
        setCursor(0)
      }
      if (reason instanceof ApiError && (reason.status === 429 || reason.message === 'EmailDeliveryFailed') && typeof reason.data.retryAfter === 'number') {
        setNow(Date.now())
        setNext(Date.now() + reason.data.retryAfter * 1000)
      }
      setError(errorText(reason))
    } finally { if (!signal.aborted) setBusy(false) }
  }
  if (location.origin !== cabinetOrigin) return <Modal title="Вход" close={close}>
    <div className="cabinet-form">
      <p role="alert">Вход доступен по адресу {cabinetOrigin}.</p>
      <div className="actions cabinet-form-actions">
        <button type="button" onClick={close}>Остаться</button>
        <button type="button" className="primary" onClick={() => location.assign(cabinetOrigin)}>Открыть кабинет</button>
      </div>
    </div>
  </Modal>
  const updateCode = (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 6)
    setInvalid(false)
    setError('')
    setCode(digits)
    setCursor(digits.length)
    if (digits.length === 6 && digits !== code) void submit(false, digits)
  }
  if (challenge) return <Modal title="Введите код из письма" variant="login-code" close={close}>
    <form className="cabinet-form" onSubmit={event => { event.preventDefault(); void submit(false) }}>
      <p id="code-hint">Код отправлен на <b>{mask}</b>. Действует 10 минут.</p>
      {challenge.testCode && <p className="test-code">ТЕСТОВЫЙ код <output aria-label="ТЕСТОВЫЙ код">{challenge.testCode}</output>
        <span>Код для локальной проверки.</span></p>}
      <div className="code-row">
        <div className="code-field" onClick={() => input.current?.focus()}>
          <div className="code-track">
            <input ref={input} aria-label="Одноразовый код" aria-invalid={invalid}
              aria-describedby={error ? 'code-hint code-error' : 'code-hint'}
              inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
              readOnly={busy} value={code} onChange={event => updateCode(event.target.value)}
              onSelect={event => setCursor(event.currentTarget.selectionStart ?? 0)}
              onPaste={event => {
                const pasted = event.clipboardData.getData('text').replace(/[\s-]/g, '')
                if (/^[0-9]{6}$/.test(pasted)) {
                  event.preventDefault()
                  updateCode(pasted)
                }
              }} />
            <div className="code-marks" aria-hidden="true">
              {Array.from({ length: 6 }, (_, index) => <span key={index} className={index === cursor ? 'current' : ''} />)}
            </div>
          </div>
        </div>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Подождите…' : <>Войти <LoginArrow /></>}
        </button>
      </div>
      {error && <p id="code-error" className="alert" role="alert">{error}</p>}
      <div className="code-footer">
        <button type="button" className="plain" disabled={busy || timer > 0} onClick={() => void submit(true)}>
          {timer ? <><LoginClock />
            Новый код через {Math.floor(timer / 60)}:{String(timer % 60).padStart(2, '0')}</> : 'Отправить код повторно'}
        </button>
        <button type="button" className="plain" disabled={busy} onClick={() => {
          setChallenge(undefined)
          setNext(0)
          setError('')
        }}>Изменить email</button>
      </div>
    </form>
  </Modal>
  return <Modal title={emailHint ? 'Войдите снова' : 'Введите email'} variant="login-code login-email" close={close}>
    <form className="cabinet-form" noValidate onSubmit={event => {
      event.preventDefault()
      const field = emailField.current
      if (!field || busy || timer) return
      if (!field.validity.valid || field.value.length > 254) {
        setEmailInvalid(true)
        setError(field.value ? 'Проверьте адрес электронной почты.' : 'Введите адрес электронной почты.')
        field.focus()
        return
      }
      void submit(true)
    }}>
      <p id="email-hint">Отправим одноразовый код для входа в СкринПак.</p>
      <div className="code-row">
        <label className="code-field email-field">
          <svg aria-hidden="true" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <rect x="2" y="4" width="20" height="16" rx="3"/><path d="m3 6 9 7 9-7"/>
          </svg>
          <input ref={emailField} type="email" aria-label="Email" aria-invalid={emailInvalid}
            aria-describedby={error ? 'email-hint email-error' : 'email-hint'}
            autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="name@example.com"
            pattern=".+@.+[.].+" required autoFocus value={email} readOnly={busy}
            onChange={event => { setEmail(event.target.value); setEmailInvalid(false); setError('') }} />
        </label>
        <button className="primary" type="submit" disabled={busy || timer > 0} aria-live="polite">
          {busy ? <><span className="email-spinner" aria-hidden="true" />Отправляем…</> : <>Получить код <LoginArrow /></>}
        </button>
      </div>
      {error && <p id="email-error" className="alert" role="alert">{error}</p>}
      <div className="code-footer"><LoginClock />{timer ? `Новый код через ${timer} с` : 'Код действует 10 минут'}</div>
    </form>
  </Modal>
}

export function Logout({ dirty, run, close }: {
  dirty: boolean; run: (save: boolean) => Promise<void>; close: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(save: boolean) {
    setBusy(true)
    setError('')
    try { await run(save) } catch (reason) { setError(errorText(reason)); setBusy(false) }
  }
  return <Modal hideClose title="Выйти из аккаунта?" close={busy ? () => {} : close}>
    <div className="cabinet-form">
      {dirty && <p>В этой вкладке есть несохранённые изменения.</p>}
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="actions cabinet-form-actions">
        <button disabled={busy} onClick={close}>Остаться</button>
        <button disabled={busy} onClick={() => void submit(false)}>{dirty ? 'Выйти без сохранения' : 'Выйти'}</button>
        {dirty && <button className="primary" disabled={busy} onClick={() => void submit(true)}>Сохранить и выйти</button>}
      </div>
    </div>
  </Modal>
}

type TransferData = Awaited<ReturnType<typeof loadDraft>>

export function Transfer({ auth, close, open, onAuthError, atLimit }: {
  atLimit?: boolean
  auth: Credentials; close: () => void; open: (id: string) => Promise<void>; onAuthError: (error: unknown) => void
}) {
  const [draft, setDraft] = useState<TransferData>()
  const [pinnedPreview, setPinnedPreview] = useState<{ project: ImportPin['project']; sources: Awaited<ReturnType<typeof pinnedSources>> }>()
  const [existing, setExisting] = useState(false)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const lifetime = useRef(new AbortController())
  useEffect(() => {
    const signal = lifetime.current.signal
    void Promise.all([loadDraft(), readImport(auth.account.id)]).then(async ([draft, pin]) => {
      if (signal.aborted) return
      setDraft(draft)
      setExisting(Boolean(pin))
      if (pin) {
        const sources = await pinnedSources(pin)
        if (!signal.aborted) setPinnedPreview({ project: pin.project, sources })
      }
    }).catch(() => { if (!signal.aborted) setProblem('Не удалось открыть локальный черновик.') })
    return () => lifetime.current.abort()
  }, [auth.account.id])
  async function move() {
    const signal = lifetime.current.signal
    setBusy(true)
    setProblem('')
    try {
      const prior = await readImport(auth.account.id)
      const pin = prior ?? (draft ? await pinImport(auth.account.id, draft.head) : undefined)
      if (!pin) throw Error('LocalDraftChanged')
      setExisting(true)
      const attempt = await api<{ importId: string; projectId: string | null }>('/draft-imports', { method: 'POST',
        body: { localDraftId: pin.head.draftId, localRevision: pin.head.revision }, key: pin.beginKey, signal }, auth)
      const current = await api<{ projectId: string | null }>(`/draft-imports/${attempt.importId}`, { signal }, auth)
      let project = current.projectId
      if (!project) {
        if (atLimit) throw new ApiError(409, 'ProjectLimitReached')
        const sources = await pinnedSources(pin)
        const body = await stage(pin.project, sources, pin.project.series.appName.trim() || 'Проект без названия',
          { scopeKind: 'draft-import', scopeId: attempt.importId }, auth, signal, undefined,
          (done, total) => { if (!signal.aborted) setProgress(`Готово ${done} из ${total} файлов`) })
        const result = await api<{ projectId: string }>(`/draft-imports/${attempt.importId}/commit`,
          { method: 'POST', body, key: pin.commitKey, signal }, auth)
        project = result.projectId
      }
      signal.throwIfAborted()
      transferMetrics(pin.head.draftId, project)
      await releaseImport(auth.account.id)
      await open(project)
      close()
    } catch (error) {
      if (!signal.aborted) {
        onAuthError(error)
        setProblem(error instanceof Error && error.message === 'DraftBusy' ? 'Закройте редактирование гостевого черновика в другой вкладке и повторите.' :
          error instanceof Error && error.message === 'LocalDraftChanged' ? 'Черновик изменился. Откройте перенос снова.' : errorText(error))
      }
    } finally { if (!signal.aborted) setBusy(false) }
  }
  const project = pinnedPreview?.project ?? draft?.snapshot.project
  const projectSources = pinnedPreview?.sources ?? draft?.sources
  const target = project && projectSources && project.frames.length ? outputFrames(project, projectSources)[0] : undefined
  return <Modal title="Найден локальный черновик" variant="cabinet-transfer-dialog" close={busy ? () => {} : close}>
    <div className="cabinet-form">
      {draft === undefined && !problem ? <p>Проверяем локальный черновик…</p> :
        !draft && !existing ? <p>В этом браузере нет локального черновика.</p> : <>
          <p>Исходники и оформление сохранятся в аккаунте <strong>{auth.account.email}</strong>. Черновик останется в браузере.</p>
          {project ? <div className="import-summary">
            {target && (target.source || target.sources) ? <FramePicture target={target} /> : <CabinetIcon name="empty-frames" />}
            <div><strong>{project.series.appName || 'Проект без названия'}</strong>
              <p>{templateFor(project.template.id).name} · {frameCountLabel(project.frames.length ? outputCount(project) : 0)}</p></div>
          </div> : existing && <p>Можно продолжить перенос ранее выбранного снимка.</p>}
        </>}
      {atLimit && !existing && <p role="status">Лимит облачных проектов исчерпан. Удалите доступный проект в разделе «Мои проекты» и повторите перенос. Черновик останется в браузере.</p>}
      {busy && <p role="status">{progress || 'Начинаем перенос…'}</p>}
      {problem && <div className="alert import-error" role="alert"><CabinetIcon name="warning" />
        <div><strong>Не удалось перенести</strong><p>{problem} Черновик доступен в этом браузере.</p></div></div>}
      <div className="actions cabinet-form-actions"><button onClick={close} disabled={busy}>Не сейчас</button>
        <button className="primary" disabled={busy || (!existing && (!draft || atLimit))} onClick={() => void move()}>
          {problem ? 'Повторить' : existing ? 'Продолжить перенос' : 'Сохранить в кабинете'}</button></div>
    </div>
  </Modal>
}
