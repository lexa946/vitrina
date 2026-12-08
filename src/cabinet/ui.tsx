import { useEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react'
import { BlobPicture, FramePicture } from '../rendering/pictures'
import { loadDraft, pinImport, pinnedSources, readImport, releaseImport, type ImportPin } from '../storage'
import { selectableTemplates, templateFor } from '../templates/templates'
import { outputCount, type TemplateId } from '../model'
import { outputFrames } from '../templates/output-frames'
import { api, ApiError, cabinetOrigin, errorText, file, stage, type Card, type Credentials } from './api'
import { CabinetIcon, CabinetMenu } from './visual'

function Modal({ title, children, close, variant = '', titleIcon }: {
  title: string; children: ReactNode; close: () => void; variant?: string; titleIcon?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog className={`export-dialog cabinet-dialog ${variant}`} ref={ref} aria-label={title} onCancel={event => {
    event.preventDefault()
    close()
  }}>
    <div className="dialog-heading">{titleIcon && <CabinetIcon name={titleIcon} />}<h2>{title}</h2>
      <button className="icon-btn" type="button" onClick={close} aria-label="Закрыть"><CabinetIcon name="close" /></button></div>
    {children}
  </dialog>
}

export function NewProject({ initialTemplate, initialName = '', descriptions, preview, submit, tryTemplates, children }: {
  initialTemplate: TemplateId; initialName?: string; descriptions: Record<TemplateId, string>; preview: (id: TemplateId) => ReactNode
  submit: (name: string, template: TemplateId) => Promise<void>; tryTemplates?: () => void; children?: ReactNode
}) {
  const [name, setName] = useState(initialName)
  const [template, setTemplate] = useState(initialTemplate)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  return <main className="shell public-page new-project" aria-labelledby="new-project-heading">
    <h1 id="new-project-heading">Новый проект</h1>
    <form onSubmit={async event => {
      event.preventDefault()
      if (busy || !name.trim()) return
      setProblem('')
      setBusy(true)
      try { await submit(name.trim(), template) }
      catch (reason) { setProblem(errorText(reason)) }
      finally { setBusy(false) }
    }}>
      <div className="new-project-name">
        <label htmlFor="new-project-name">Название проекта</label>
        <input id="new-project-name" aria-describedby="new-project-name-help" required maxLength={120} disabled={busy}
          value={name} onChange={event => setName(event.target.value)} />
        <p id="new-project-name-help">Это название будет видно в «Моих проектах».</p>
      </div>
      <fieldset disabled={busy} onFocus={event => {
        const radio = event.target
        if (!(radio instanceof HTMLInputElement) || radio.name !== 'template') return
        const card = radio.closest('.template-card')
        const grid = card?.parentElement
        if (card && grid && card.clientHeight + 12 <= grid.clientHeight) {
          card.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        }
      }}>
        <legend>Выберите шаблон</legend>
        <div className="new-project-grid">
          {selectableTemplates.map(item => {
            const id = item.id as TemplateId
            return <div key={id} className="template-card">
              <div className={`template-art ${id}`}>{preview(id)}</div>
              <label className="new-project-option">
                <input type="radio" name="template" value={id} checked={template === id}
                  aria-labelledby={`template-name-${id}`} aria-describedby={`template-description-${id}`} onChange={() => setTemplate(id)} />
                <strong id={`template-name-${id}`}>{item.name}</strong>
                <span id={`template-description-${id}`}>{descriptions[id]}</span>
              </label>
            </div>
          })}
        </div>
      </fieldset>
      {children}
      {problem && <p className="alert" role="alert">{problem}</p>}
      <div className="actions new-project-next">
        {tryTemplates && <button className="plain new-project-try" type="button" disabled={busy}
          onClick={tryTemplates}>Примерить на своих скриншотах</button>}
        <p>Далее — загрузка скриншотов.</p>
        <button className="primary" type="submit" disabled={busy || !name.trim()}>
          {busy ? 'Создаём…' : 'Создать проект'}<CabinetIcon name="arrow-right" />
        </button>
      </div>
    </form>
  </main>
}

export function RenameProject({ initialName, close, submit }: {
  initialName: string; close: () => void; submit: (name: string) => void
}) {
  const [name, setName] = useState(initialName)
  return <Modal title="Переименовать проект" close={close}>
    <form className="cabinet-form" onSubmit={event => {
      event.preventDefault()
      if (name.trim()) submit(name.trim())
    }}>
      <label>Название проекта<input autoFocus required maxLength={120} value={name}
        onChange={event => setName(event.target.value)} /></label>
      <div className="actions cabinet-form-actions">
        <button type="button" onClick={close}>Отмена</button>
        <button className="primary" type="submit" disabled={!name.trim()}>Сохранить</button>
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
  if (location.origin !== cabinetOrigin) return <Modal title="Вход в Витрину" close={close}>
    <div className="cabinet-form">
      <p role="alert">Тестовый вход доступен по адресу {cabinetOrigin}.</p>
      <div className="actions cabinet-form-actions">
        <button type="button" onClick={close}>Остаться</button>
        <button type="button" className="primary" onClick={() => location.assign(cabinetOrigin)}>Открыть кабинет</button>
      </div>
    </div>
  </Modal>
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
const date = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', year: 'numeric' })
const plural = new Intl.PluralRules('ru')
const quantity = (amount: number, labels: { one: string; few: string; many: string }) =>
  `${amount} ${labels[plural.select(amount) as keyof typeof labels] ?? labels.many}`
const statusNames = { draft: 'Черновик', exported: 'Экспортирован', modified: 'Изменён после экспорта' }

const frameCountLabel = (count: number) => quantity(count, { one: 'кадр', few: 'кадра', many: 'кадров' })
const actions = { rename: 'Переименовать', duplicate: 'Дублировать', delete: 'Удалить' } as const

function PrivateThumbnail({ src, auth, count }: { src: string | null; auth: Credentials; count: number }) {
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
  return <div className={`cabinet-thumb ${blob ? 'has-cover' : ''}`} ref={ref}>
    {blob ? <BlobPicture blob={blob} /> : <div className="cabinet-no-frame">
      {count === 0 ? <><CabinetIcon name="empty-frames" />Нет кадров</> : <span>Превью недоступно</span>}
    </div>}
  </div>
}

function SearchIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" />
  </svg>
}

export function Projects({ auth, seed, open, create, createRef, createDisabled, order, changeOrder, onAuthError, hidden }: {
  auth: Credentials; seed: number; open: (id: string) => Promise<void>; create: () => void;
  createRef: Ref<HTMLButtonElement>; createDisabled: boolean
  order: 'asc' | 'desc'; changeOrder: () => void; onAuthError: (reason: unknown) => void; hidden: boolean
}) {
  const [list, setList] = useState<Listing>()
  const [problem, setProblem] = useState('')
  const [query, setQuery] = useState(0)
  const [search, setSearch] = useState('')
  const searchField = useRef<HTMLInputElement>(null)
  const [opening, setOpening] = useState('')
  const [action, setAction] = useState<{ type: 'rename' | 'duplicate' | 'delete'; card: Card }>()
  const controller = useRef<AbortController | null>(null)

  useEffect(() => {
    const load = new AbortController()
    controller.current = load
    setList(undefined)
    setProblem('')
    void api<Listing>(order === 'asc' ? '/projects?order=asc' : '/projects', { signal: load.signal }, auth).then(result => {
      if (!load.signal.aborted) setList(result)
    }).catch(error => {
      if (!load.signal.aborted) { setProblem(errorText(error)); onAuthError(error) }
    })
    return () => load.abort()
  }, [auth, seed, query, order, onAuthError])

  const term = search.trim().toLocaleLowerCase('ru')
  const searching = Boolean(term)
  const projects = list?.projects.filter(card => card.projectName.toLocaleLowerCase('ru').includes(term)) ?? []
  const pendingSearch = searching && Boolean(list?.nextCursor)
  function clearSearch() {
    setSearch('')
    searchField.current?.focus()
  }

  useEffect(() => {
    if (!searching || !list?.nextCursor || opening || problem) return
    const load = new AbortController()
    async function completeList(initial: Listing) {
      const projects = new Map(initial.projects.map(card => [card.projectId, card]))
      let cursor = initial.nextCursor
      try {
        while (cursor && !load.signal.aborted) {
          const params = new URLSearchParams({ cursor, order })
          const page = await api<Listing>(`/projects?${params}`, { signal: load.signal }, auth)
          for (const card of page.projects) projects.set(card.projectId, card)
          cursor = page.nextCursor
        }
        if (!load.signal.aborted) setList({ projects: [...projects.values()], nextCursor: null })
      } catch (error) {
        if (!load.signal.aborted) { setProblem(errorText(error)); onAuthError(error) }
      }
    }
    void completeList(list)
    return () => load.abort()
  }, [auth, list, onAuthError, opening, order, problem, searching])

  async function more() {
    const signal = controller.current?.signal
    if (!list?.nextCursor || !signal || opening) return
    setOpening('more')
    try {
      const params = new URLSearchParams({ cursor: list.nextCursor })
      if (order === 'asc') params.set('order', order)
      const page = await api<Listing>(`/projects?${params}`, { signal }, auth)
      if (!signal.aborted) {
        const unique = new Map([...list.projects, ...page.projects].map(item => [item.projectId, item]))
        setList({ projects: [...unique.values()], nextCursor: page.nextCursor })
      }
    } catch (error) { if (!signal.aborted) { setProblem(errorText(error)); onAuthError(error) } }
    finally { if (!signal.aborted) setOpening('') }
  }

  async function openCard(card: Card) {
    if (opening || card.deletionPending) return
    setOpening(card.projectId)
    try { await open(card.projectId) } catch (error) { setProblem(errorText(error)); onAuthError(error) }
    finally { setOpening('') }
  }

  return <main className="shell public-page cabinet cabinet-list" hidden={hidden}>
    <h1>Мои проекты</h1><p className="lede">{list?.projects.length === 0
      ? 'У вас пока нет проектов. Создайте первый, чтобы сохранить серию.' : 'Сохранённые серии для ваших приложений.'}</p>
    {problem && (list ? <p className="alert" role="alert">{problem} {pendingSearch && <button type="button" onClick={() => setProblem('')}>Повторить</button>}</p> :
      <div className="cabinet-blank" role="alert"><CabinetIcon name="load-error" /><h2>Не удалось загрузить проекты</h2>
        <button className="primary" onClick={() => setQuery(value => value + 1)}><CabinetIcon name="retry" />Повторить</button></div>)}
    {!problem && !list && <div className="cabinet-blank" role="status">Загружаем проекты…</div>}
    {list && list.projects.length > 0 &&
      <><div className="cabinet-count cabinet-search-toolbar">
        <div className="cabinet-search" role="search">
          <label htmlFor="cabinet-project-search">Поиск по проектам</label>
          <div className="cabinet-search-field">
            <SearchIcon />
            <input id="cabinet-project-search" ref={searchField} type="search" value={search}
              placeholder="Введите название проекта" onChange={event => setSearch(event.currentTarget.value)}
              onKeyDown={event => { if (event.key === 'Escape' && search) { event.preventDefault(); clearSearch() } }} />
            {search && <button type="button" aria-label="Очистить запрос" onClick={clearSearch}>×</button>}
          </div>
        </div>
        <span className="cabinet-sort">Сортировка <button type="button" onClick={changeOrder} disabled={Boolean(opening)}
          aria-label={`По дате изменения: ${order === 'asc' ? 'сначала старые' : 'сначала новые'}`}
          data-order={order}>По дате изменения <CabinetIcon name="sort-desc" /></button></span></div>
      <strong className="cabinet-search-count" role="status">{pendingSearch ? (problem ? 'Поиск прерван' : 'Ищем проекты…') :
        (searching ? 'Найдено ' : '') + quantity(projects.length, { one: 'проект', few: 'проекта', many: 'проектов' })}</strong></>}
    {(list || problem) && <>
      <div className={`cabinet-grid${list?.projects.length ? '' : ' cabinet-grid-empty'}`}>
        <button type="button" ref={createRef} className="cabinet-card cabinet-create-card" disabled={createDisabled || Boolean(opening)} onClick={create}>
          <span className="cabinet-thumb" aria-hidden="true"><span className="cabinet-create-plus" /></span>
          <span className="cabinet-create-label">Новый проект</span>
        </button>
        {searching && !pendingSearch && !projects.length && list?.projects.length ? <section className="cabinet-search-empty">
          <span><SearchIcon /></span><h2>Проекты не найдены</h2>
          <p>Попробуйте другой запрос или вернитесь ко всем проектам.</p>
          <button type="button" onClick={clearSearch}>Очистить поиск</button>
        </section> : null}
        {projects.map(card => <article
        className={`cabinet-card ${card.template.id}${opening || card.deletionPending ? '' : ' openable'}`} key={card.projectId}
        onClick={event => {
          if (event.target instanceof Element && !event.target.closest('button, .project-menu')) void openCard(card)
        }}>
        <PrivateThumbnail key={card.thumbnailUrl ?? ''} src={card.thumbnailUrl} auth={auth} count={card.frameCount} />
        <div className="cabinet-card-text">
          <h2 title={card.projectName}>{card.projectName}</h2><p>{templateFor(card.template.id).name} · {frameCountLabel(card.frameCount)}</p>
          <div className="cabinet-card-info"><span className={`project-status ${card.status}`}>{card.deletionPending ? 'Удаляем…' : statusNames[card.status]}</span>
            <time dateTime={card.updatedAt}>{date.format(new Date(card.updatedAt)).replace(/\sг\.$/, '')}</time></div>
          <div className="cabinet-card-info">
            <button className="plain" disabled={Boolean(opening) || card.deletionPending} onClick={() => void openCard(card)}>
              {opening === card.projectId ? 'Открываем…' : card.frameCount < 3 ? 'Продолжить загрузку' : 'Открыть в редакторе'}
              <CabinetIcon name="arrow-right" /></button>
            {!card.deletionPending && <CabinetMenu label={`Действия проекта ${card.projectName}`} summary={<CabinetIcon name="more" />}>
              {(['rename', 'duplicate', 'delete'] as const).map(type => <button className={`project-action-${type}`} key={type}
                onClick={() => setAction({ type, card })}><CabinetIcon name={type} />{actions[type]}</button>)}
            </CabinetMenu>}
          </div>
        </div>
      </article>)}</div>
      {!searching && list?.nextCursor && <button className="cabinet-more" disabled={Boolean(opening)} onClick={() => void more()}>Показать ещё</button>}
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
  const title = { rename: 'Переименовать проект', duplicate: 'Дублировать проект', delete: `Удалить «${card.projectName}»?` }[type]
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
  return <Modal title={title} variant={`cabinet-${type}-dialog`} titleIcon={type === 'delete' ? 'delete-warning' : undefined} close={busy ? () => {} : close}>
    <form className="cabinet-form" onSubmit={submit}>
      {type === 'delete' ? <p>Проект исчезнет из кабинета. Исходники останутся доступны в проектах, которые их используют.</p> :
        <>{type === 'duplicate' && <p>Копия сохранит оформление и исходные кадры проекта «{card.projectName}».</p>}
          <label>Название проекта<input autoFocus value={name} onChange={event => setName(event.target.value)} required maxLength={120} readOnly={submitted} /></label></>}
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
            {target && (target.source || target.v3Sources) ? <FramePicture target={target} /> : <CabinetIcon name="empty-frames" />}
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
