import { useEffect, useRef, useState, type FormEvent, type Ref } from 'react'
import { track } from '../analytics'
import { BlobPicture } from '../rendering/pictures'
import { templateFor } from '../templates/templates'
import { api, ApiError, errorText, file, type Card, type Credentials } from './api'
import { hasPro, projectLimit, reachedProjectLimit } from './contracts'
import { Modal } from './modal'
import { CabinetIcon, CabinetMenu } from './visual'

type Listing = { atLimit: boolean; projects: Card[]; nextCursor: string | null }
const date = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', year: 'numeric' })
const plural = new Intl.PluralRules('ru')
const quantity = (amount: number, labels: { one: string; few: string; many: string }) =>
  `${amount} ${labels[plural.select(amount) as keyof typeof labels] ?? labels.many}`
const statusNames = { draft: 'Черновик', exported: 'Экспортирован', modified: 'Изменён после экспорта' }

export const frameCountLabel = (count: number) => quantity(count, { one: 'кадр', few: 'кадра', many: 'кадров' })
const actions = { rename: 'Переименовать', duplicate: 'Дублировать', delete: 'Удалить' } as const

function PrivateThumbnail({ src, auth, count, compact }: { src: string | null; auth: Credentials; count: number; compact?: boolean }) {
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
    {blob ? <BlobPicture blob={blob} /> : compact ? <CabinetIcon name="empty-frames" /> : <div className="cabinet-no-frame">
      {count === 0 ? <><CabinetIcon name="empty-frames" />Нет кадров</> : <span>Превью недоступно</span>}
    </div>}
  </div>
}

function SearchIcon() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" />
  </svg>
}

export function Projects({ auth, seed, open, create, createRef, createDisabled, order, changeOrder, onAuthError, hidden, onLimitChange }: {
  onLimitChange: (atLimit: boolean) => void
  auth: Credentials; seed: number; open: (id: string) => Promise<void>; create: () => void;
  createRef: Ref<HTMLButtonElement>; createDisabled: boolean
  order: 'asc' | 'desc'; changeOrder: () => void; onAuthError: (reason: unknown) => void; hidden: boolean
}) {
  const [list, setList] = useState<Listing>()
  const [problem, setProblem] = useState('')
  const [query, setQuery] = useState(0)
  const [search, setSearch] = useState('')
  const searchField = useRef<HTMLInputElement>(null)
  const [locked, setLocked] = useState(false)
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

  const atLimit = list ? reachedProjectLimit(list, auth.account) : false
  const proFull = atLimit && hasPro(auth.account)
  useEffect(() => {
    if (list) onLimitChange(atLimit)
  }, [list, atLimit, onLimitChange])
  const reportedLimit = useRef(false)
  useEffect(() => {
    if (!list || hidden) return
    if (atLimit && !reportedLimit.current) track('project_limit')
    reportedLimit.current = atLimit
  }, [atLimit, list, hidden])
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
        if (!load.signal.aborted) setList({ ...initial, projects: [...projects.values()], nextCursor: null })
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
        setList({ ...page, projects: [...unique.values()], nextCursor: page.nextCursor })
      }
    } catch (error) { if (!signal.aborted) { setProblem(errorText(error)); onAuthError(error) } }
    finally { if (!signal.aborted) setOpening('') }
  }

  async function openCard(card: Card) {
    if (opening || card.deletionPending) return
    if (card.locked) return setLocked(true)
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
      {proFull && <div className="cabinet-quota" role="status">
        <strong>Использовано {projectLimit(auth.account)} из {projectLimit(auth.account)} проектов</strong>
        <span>Чтобы создать новый проект, удалите один из текущих через меню «•••».</span>
      </div>}
      {(!proFull || searching) && <strong className="cabinet-search-count" role="status">{pendingSearch ? (problem ? 'Поиск прерван' : 'Ищем проекты…') :
        (searching ? 'Найдено ' : '') + quantity(projects.length, { one: 'проект', few: 'проекта', many: 'проектов' })}</strong>}</>}
    {(list || problem) && <>
      <div className={`cabinet-grid${list?.projects.length ? '' : ' cabinet-grid-empty'}`}>
        {atLimit && !hasPro(auth.account) && <a className="cabinet-card cabinet-limit" href="/pricing?from=limit">
          <span className="cabinet-limit-icon" aria-hidden="true"><span className="cabinet-create-plus" /></span>
          <strong>Новый проект</strong>
          <span>Бесплатное место занято.<br />С PRO — до {projectLimit({ isPro: true })} проектов.</span>
          <span className="cabinet-limit-action">Посмотреть тарифы</span>
          <small>Чтобы освободить место, удалите проект через меню «•••».</small>
        </a>}
        {list && !atLimit && <button type="button" ref={createRef} className="cabinet-card cabinet-create-card" disabled={createDisabled || Boolean(opening)} onClick={create}>
          <span className="cabinet-thumb" aria-hidden="true"><span className="cabinet-create-plus" /></span>
          <span className="cabinet-create-label">Новый проект</span>
        </button>}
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
          <h2 title={card.projectName}><button className="plain" disabled={Boolean(opening) || card.deletionPending}
            onClick={() => void openCard(card)}>{opening === card.projectId ? 'Открываем…' : card.projectName}</button></h2>
          <p>{templateFor(card.template.id).name} · {frameCountLabel(card.frameCount)}</p>
          <div className="cabinet-card-info"><span className={`project-status ${card.status}`}>{card.locked ? 'Только PRO' : card.deletionPending ? 'Удаляем…' : statusNames[card.status]}</span>
            <time dateTime={card.updatedAt}>{date.format(new Date(card.updatedAt)).replace(/\sг\.$/, '')}</time></div>
        </div>
            {!card.deletionPending && <CabinetMenu label={`Действия проекта ${card.projectName}`} summary={<CabinetIcon name="more" />}>
              {card.locked && <button onClick={() => location.assign('/pricing?from=locked')}>Подключить PRO</button>}
              {(['rename', 'duplicate', 'delete'] as const).map(type => (card.locked && type !== 'delete') || (atLimit && type === 'duplicate') ? null : <button className={`project-action-${type}`} key={type}
                onClick={() => setAction({ type, card })}><CabinetIcon name={type} />{actions[type]}</button>)}
            </CabinetMenu>}
      </article>)}</div>
      {!searching && list?.nextCursor && <button className="cabinet-more" disabled={Boolean(opening)} onClick={() => void more()}>Показать ещё</button>}
    </>}
    {locked && <Modal hideClose title="Только PRO" close={() => setLocked(false)}>
      <div className="cabinet-form">
        <p>Проект сохранён и станет доступен после подключения PRO.</p>
        <div className="actions cabinet-form-actions">
          <button onClick={() => setLocked(false)}>Закрыть</button>
          <button className="primary" onClick={() => location.assign('/pricing?from=locked')}>Подключить PRO</button>
        </div>
      </div>
    </Modal>}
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
        if (error instanceof ApiError && (error.status === 422 || error.code === 'ProjectNameTaken')) {
          key.current = crypto.randomUUID()
          setSubmitted(false)
        }
      }
    } finally { if (!signal.aborted) setBusy(false) }
  }
  return <Modal title={type === 'delete' ? 'Удалить проект?' : title} accessibleTitle={title} variant={`cabinet-${type}-dialog`} close={busy ? () => {} : close}>
    <form className="cabinet-form" onSubmit={submit}>
      {type === 'delete' ? <>
        <div className="delete-preview">
          <PrivateThumbnail compact src={card.thumbnailUrl} auth={auth} count={card.frameCount} />
          <div><strong>{card.projectName}</strong>
            <p>{frameCountLabel(card.frameCount)} · {templateFor(card.template.id).name}</p></div>
        </div>
        <p>Проект исчезнет из кабинета. Исходники останутся в других проектах, где они используются.</p>
      </> :
        <>{type === 'duplicate' && <p>Копия сохранит оформление и исходные кадры проекта «{card.projectName}».</p>}
          <label>Название проекта<input autoFocus value={name} onChange={event => { setName(event.target.value); setProblem('') }} required maxLength={120} readOnly={submitted} /></label></>}
      {problem && <p className="alert" role="alert">{problem}</p>}
      <div className="actions cabinet-form-actions"><button type="button" disabled={busy} onClick={close}>Отмена</button>
        <button className={type === 'delete' ? 'danger' : 'primary'} type="submit" disabled={busy}>
          {busy ? 'Выполняем…' : problem ? 'Повторить' : type === 'delete' ? <>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
            </svg>Удалить проект</> : type === 'duplicate' ? 'Создать копию' : 'Сохранить'}</button>
      </div>
    </form>
  </Modal>
}

