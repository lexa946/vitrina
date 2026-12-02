import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { BlobPicture, FramePicture } from '../pictures'
import { loadDraft, pinImport, pinnedSources, readImport, releaseImport } from '../storage'
import { templateFor } from '../templates'
import { api, ApiError, errorText, file, stage, type Card, type Credentials } from './api'

function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog className="export-dialog cabinet-dialog" ref={ref} aria-label={title} onCancel={event => {
    event.preventDefault()
    close()
  }}>
    <div className="dialog-heading"><h2>{title}</h2><button className="icon-btn" onClick={close} aria-label="Закрыть">×</button></div>
    {children}
  </dialog>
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
  return <Modal title={emailHint ? 'Войдите снова' : 'Вход в Витрину'} close={close}>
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
  return <Modal title="Выйти из аккаунта?" close={busy ? () => {} : close}>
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

type Listing = { projects: Card[]; nextCursor: string | null }
const date = new Intl.DateTimeFormat('ru', { dateStyle: 'medium' })
const plural = new Intl.PluralRules('ru')
const quantity = (amount: number, labels: { one: string; few: string; many: string }) =>
  `${amount} ${labels[plural.select(amount) as keyof typeof labels] ?? labels.many}`
const statusNames = { draft: 'Черновик', exported: 'Экспортирован', modified: 'Изменён после экспорта' }

function PrivateThumbnail({ src, auth }: { src: string | null; auth: Credentials }) {
  const ref = useRef<HTMLDivElement>(null)
  const [blob, setBlob] = useState<Blob>()
  useEffect(() => {
    const abort = new AbortController()
    if (!src) return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      void file(src, auth, abort.signal).then(result => { if (!abort.signal.aborted) setBlob(result) }).catch(() => {})
    })
    observer.observe(ref.current!)
    return () => { observer.disconnect(); abort.abort(); setBlob(undefined) }
  }, [src, auth])
  return <div className="cabinet-thumb" ref={ref}>{blob ? <BlobPicture blob={blob} /> :
    <div className="cabinet-no-frame">{src ? '' : 'Нет кадров'}</div>}</div>
}

export function Projects({ auth, seed, open, create, catalog, transfer, onAuthError }: {
  auth: Credentials; seed: number; open: (id: string) => Promise<void>; create: () => void;
  catalog: () => void; transfer: () => void; onAuthError: (reason: unknown) => void
}) {
  const [list, setList] = useState<Listing>()
  const [problem, setProblem] = useState('')
  const [query, setQuery] = useState(0)
  const [opening, setOpening] = useState('')
  const [action, setAction] = useState<{ type: 'rename' | 'duplicate' | 'delete'; card: Card }>()
  const controller = useRef<AbortController | null>(null)

  useEffect(() => {
    const load = new AbortController()
    controller.current = load
    setList(undefined)
    setProblem('')
    void api<Listing>('/projects', { signal: load.signal }, auth).then(result => {
      if (!load.signal.aborted) setList(result)
    }).catch(error => {
      if (!load.signal.aborted) { setProblem(errorText(error)); onAuthError(error) }
    })
    return () => load.abort()
  }, [auth, seed, query, onAuthError])

  async function more() {
    const signal = controller.current?.signal
    if (!list?.nextCursor || !signal || opening) return
    setOpening('more')
    try {
      const page = await api<Listing>(`/projects?cursor=${encodeURIComponent(list.nextCursor)}`, { signal }, auth)
      if (!signal.aborted) {
        const unique = new Map([...list.projects, ...page.projects].map(item => [item.projectId, item]))
        setList({ projects: [...unique.values()], nextCursor: page.nextCursor })
      }
    } catch (error) { if (!signal.aborted) { setProblem(errorText(error)); onAuthError(error) } }
    finally { if (!signal.aborted) setOpening('') }
  }

  return <main className="shell public-page cabinet">
    <div className="page-heading"><div><h1>Мои проекты</h1><p className="lede">Сохранённые серии для ваших приложений.</p></div>
      <button onClick={transfer}>Перенести локальный черновик</button></div>
    {problem && <div className="cabinet-blank" role="alert"><h2>Не удалось открыть кабинет</h2><p>{problem}</p>
      <button onClick={() => setQuery(value => value + 1)}>Повторить</button></div>}
    {!problem && !list && <div className="cabinet-blank" role="status">Загружаем проекты…</div>}
    {list?.projects.length === 0 && <div className="cabinet-blank"><h2>У вас пока нет проектов</h2>
      <p>Здесь появятся серии, которые вы сохраните для своих приложений.</p>
      <div className="actions"><button className="primary" onClick={create}>Создать проект</button><button onClick={catalog}>Выбрать шаблон</button></div>
    </div>}
    {list && list.projects.length > 0 && <>
      <p className="cabinet-count">{quantity(list.projects.length, { one: 'проект', few: 'проекта', many: 'проектов' })} <span>По дате изменения</span></p>
      <div className="cabinet-grid">{list.projects.map(card => <article className={`cabinet-card ${card.template.id}`} key={card.projectId}>
        <PrivateThumbnail src={card.thumbnailUrl} auth={auth} />
        <div className="cabinet-card-text">
          <h2>{card.projectName}</h2><p>{templateFor(card.template.id).name} · {quantity(card.frameCount, { one: 'кадр', few: 'кадра', many: 'кадров' })}</p>
          <div className="cabinet-card-info"><span className={`project-status ${card.status}`}>{card.deletionPending ? 'Удаляем…' : statusNames[card.status]}</span>
            <time dateTime={card.updatedAt}>{date.format(new Date(card.updatedAt))}</time></div>
          <div className="cabinet-card-info">
            <button className="plain" disabled={Boolean(opening) || card.deletionPending} onClick={async () => {
              setOpening(card.projectId)
              try { await open(card.projectId) } catch (error) { setProblem(errorText(error)); onAuthError(error) }
              finally { setOpening('') }
            }}>{opening === card.projectId ? 'Открываем…' : card.frameCount < 3 ? 'Продолжить загрузку' : 'Открыть в редакторе'}</button>
            {!card.deletionPending && <details className="project-menu">
              <summary aria-label={`Действия проекта ${card.projectName}`}>···</summary>
              <div>{(['rename', 'duplicate', 'delete'] as const).map((type, i) => <button key={type} onClick={event => {
                event.currentTarget.closest('details')?.removeAttribute('open')
                setAction({ type, card })
              }}>{['Переименовать', 'Дублировать', 'Удалить'][i]}</button>)}</div>
            </details>}
          </div>
        </div>
      </article>)}</div>
      {list.nextCursor && <button className="cabinet-more" disabled={Boolean(opening)} onClick={() => void more()}>Показать ещё</button>}
    </>}
    {action && <ProjectAction {...action} auth={auth} onAuthError={onAuthError} close={() => setAction(undefined)}
      done={() => { setAction(undefined); setQuery(value => value + 1) }} />}
  </main>
}

function ProjectAction({ type, card, auth, close, done, onAuthError }: {
  type: 'rename' | 'duplicate' | 'delete'; card: Card; auth: Credentials
  close: () => void; done: () => void; onAuthError: (error: unknown) => void
}) {
  const [name, setName] = useState(card.projectName + (type === 'duplicate' ? ' · копия' : ''))
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const key = useRef(crypto.randomUUID())
  const lifetime = useRef(new AbortController())
  useEffect(() => () => lifetime.current.abort(), [])
  const title = { rename: 'Переименовать проект', duplicate: 'Дублировать проект', delete: 'Удалить проект?' }[type]
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setSubmitted(true)
    setProblem('')
    const signal = lifetime.current.signal
    try {
      const id = `/projects/${card.projectId}`
      const response = await api<{ state?: string; operationId?: string }>(
        type === 'duplicate' ? id + '/duplicate' : id, {
          method: type === 'rename' ? 'PATCH' : type === 'duplicate' ? 'POST' : 'DELETE',
          body: type === 'delete' ? undefined : { projectName: name.trim() }, revision: card.revision, key: key.current, signal,
        }, auth)
      if (response?.state === 'pending') {
        for (let attempt = 0; attempt < 20; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 300))
          const result = await api<{ state: string }>(`/operations/${response.operationId}`, { signal }, auth)
          if (result.state === 'deleted') { done(); return }
        }
        throw new ApiError(503, 'DeletionPending')
      }
      done()
    } catch (error) {
      if (!signal.aborted) {
        onAuthError(error)
        setProblem(errorText(error))
        if (error instanceof ApiError && error.status === 422) setSubmitted(false)
      }
    } finally { if (!signal.aborted) setBusy(false) }
  }
  return <Modal title={title} close={busy ? () => {} : close}>
    <form className="cabinet-form" onSubmit={submit}>
      {type === 'delete' ? <p>Проект «{card.projectName}» исчезнет из кабинета. Исходники останутся доступны в проектах, которые их используют.</p> :
        <label>Название проекта<input value={name} onChange={event => setName(event.target.value)} required maxLength={120} readOnly={submitted} /></label>}
      {problem && <p className="alert" role="alert">{problem}</p>}
      <div className="actions cabinet-form-actions"><button type="button" disabled={busy} onClick={close}>Отмена</button>
        <button className={type === 'delete' ? 'danger' : 'primary'} type="submit" disabled={busy}>
          {busy ? 'Выполняем…' : problem ? 'Повторить' : type === 'delete' ? 'Удалить' : type === 'duplicate' ? 'Создать копию' : 'Сохранить'}</button>
      </div>
    </form>
  </Modal>
}

type TransferData = Awaited<ReturnType<typeof loadDraft>>
export function Transfer({ auth, close, open, onAuthError }: {
  auth: Credentials; close: () => void; open: (id: string) => Promise<void>; onAuthError: (error: unknown) => void
}) {
  const [draft, setDraft] = useState<TransferData>()
  const [existing, setExisting] = useState(false)
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')
  const lifetime = useRef(new AbortController())
  useEffect(() => {
    const signal = lifetime.current.signal
    void Promise.all([loadDraft(), readImport(auth.account.id)]).then(([draft, pin]) => {
      if (!signal.aborted) { setDraft(draft); setExisting(Boolean(pin)) }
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
  const project = draft?.snapshot.project
  const frame = project?.frames[0]
  const source = frame && draft?.sources.get(frame.sourceId)
  return <Modal title="Перенос локального черновика" close={busy ? () => {} : close}>
    <div className="cabinet-form">
      {draft === undefined && !problem ? <p>Проверяем локальный черновик…</p> :
        !draft && !existing ? <p>В этом браузере нет локального черновика.</p> : <>
          <p>Исходники и оформление сохранятся в аккаунте <strong>{auth.account.email}</strong>. Черновик останется в браузере.</p>
          {existing ? <p>Можно продолжить перенос ранее выбранного снимка.</p> : project && <div className="import-summary">
            {frame && source && <FramePicture target={{ project, frame, source, index: 0 }} />}
            <div><strong>{project.series.appName || 'Проект без названия'}</strong>
              <p>{templateFor(project.template.id).name} · {project.frames.length} кадров</p></div>
          </div>}
        </>}
      {busy && <p role="status">{progress || 'Начинаем перенос…'}</p>}
      {problem && <p className="alert" role="alert">{problem} Локальный черновик доступен.</p>}
      <div className="actions cabinet-form-actions"><button onClick={close} disabled={busy}>Не сейчас</button>
        <button className="primary" disabled={busy || (!draft && !existing)} onClick={() => void move()}>
          {problem ? 'Повторить' : existing ? 'Продолжить перенос' : 'Сохранить в кабинете'}</button></div>
    </div>
  </Modal>
}
