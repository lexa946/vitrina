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

type Challenge = { challengeId: string; resendAfter: number; testCode?: string }
type Verified = Credentials & { testMode: boolean }
export function Login({ onSuccess, close, emailHint = '' }: {
  onSuccess: (auth: Credentials) => void; close: () => void; emailHint?: string
}) {
  const [email, setEmail] = useState(emailHint)
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState<Challenge>()
  const [next, setNext] = useState(0)
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const timer = Math.max(0, Math.ceil((next - now) / 1000))
  const lifetime = useRef(new AbortController())
  useEffect(() => {
    const signal = lifetime.current
    const tick = window.setInterval(() => setNow(Date.now()), 500)
    return () => { window.clearInterval(tick); signal.abort() }
  }, [])
  const mask = email.replace(/^(.)([^@]*)@/, '$1•••@')
  const submit = async (send: boolean) => {
    if (busy || (send && timer)) return
    setBusy(true)
    setError('')
    const signal = lifetime.current.signal
    try {
      if (send) {
        const issued = await api<Challenge>('/auth/challenges', { method: 'POST', body: { email }, signal })
        setChallenge(issued)
        setNow(Date.now())
        setNext(Date.now() + issued.resendAfter * 1000)
        setCode('')
      } else if (challenge) {
        const auth = await api<Verified>('/auth/verify', { method: 'POST', body: { challengeId: challenge.challengeId, code }, signal })
        if (!signal.aborted) onSuccess(auth)
      }
    } catch (reason) {
      if (signal.aborted) return
      if (reason instanceof ApiError && reason.status === 429 && typeof reason.data.retryAfter === 'number') {
        setNow(Date.now())
        setNext(Date.now() + reason.data.retryAfter * 1000)
      }
      setError(errorText(reason))
    } finally { if (!signal.aborted) setBusy(false) }
  }
  if (location.origin !== cabinetOrigin) return <Modal title="Вход" close={close}>
    <div className="cabinet-form">
      <p role="alert">Тестовый вход доступен по адресу {cabinetOrigin}.</p>
      <div className="actions cabinet-form-actions">
        <button type="button" onClick={close}>Остаться</button>
        <button type="button" className="primary" onClick={() => location.assign(cabinetOrigin)}>Открыть кабинет</button>
      </div>
    </div>
  </Modal>
  return <Modal title={emailHint ? 'Войдите снова' : 'Вход'} close={close}>
    <form className="cabinet-form" onSubmit={event => { event.preventDefault(); void submit(!challenge) }}>
      {!challenge ? <>
        <p>Введите email, чтобы открыть сохранённые проекты.</p>
        <label>Email<input type="email" autoComplete="email" required autoFocus value={email} onChange={event => setEmail(event.target.value)} /></label>
      </> : <>
        <p>Адрес для входа — {mask}.</p>
        {challenge.testCode && <p className="test-code">ТЕСТОВЫЙ код <output aria-label="ТЕСТОВЫЙ код">{challenge.testCode}</output>
          <span>Код для локальной проверки.</span></p>}
        <label>Одноразовый код<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required
          value={code} onChange={event => setCode(event.target.value)} /></label>
        <div className="actions">
          <button type="button" disabled={busy || timer > 0} onClick={() => void submit(true)}>
            {timer ? `Новый код через ${timer} с` : 'Запросить новый код'}</button>
          <button type="button" className="plain" disabled={busy} onClick={() => { setChallenge(undefined); setNext(0); setError('') }}>Изменить email</button>
        </div>
      </>}
      {error && <p className="alert" role="alert">{error}</p>}
      <div className="actions cabinet-form-actions">
        <button type="button" onClick={close}>Закрыть</button>
        <button className="primary" disabled={busy || (!challenge && timer > 0)} type="submit">
          {busy ? 'Проверяем…' : challenge ? 'Войти' : timer ? `Новый код через ${timer} с` : 'Получить код'}</button>
      </div>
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

export function Transfer({ auth, close, open, onAuthError }: {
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
        const sources = await pinnedSources(pin)
        const body = await stage(pin.project, sources, pin.project.series.appName.trim() || 'Проект без названия',
          { scopeKind: 'draft-import', scopeId: attempt.importId }, auth, signal, undefined,
          (done, total) => { if (!signal.aborted) setProgress(`Готово ${done} из ${total} файлов`) })
        const result = await api<{ projectId: string }>(`/draft-imports/${attempt.importId}/commit`,
          { method: 'POST', body, key: pin.commitKey, signal }, auth)
        project = result.projectId
      }
      signal.throwIfAborted()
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
      {busy && <p role="status">{progress || 'Начинаем перенос…'}</p>}
      {problem && <div className="alert import-error" role="alert"><CabinetIcon name="warning" />
        <div><strong>Не удалось перенести</strong><p>{problem} Черновик доступен в этом браузере.</p></div></div>}
      <div className="actions cabinet-form-actions"><button onClick={close} disabled={busy}>Не сейчас</button>
        <button className="primary" disabled={busy || (!draft && !existing)} onClick={() => void move()}>
          {problem ? 'Повторить' : existing ? 'Продолжить перенос' : 'Сохранить в кабинете'}</button></div>
    </div>
  </Modal>
}
