import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import logo from '../assets/brand/vitrina-logo.png'
import punktIcon from '../assets/brand/punkt-icon.png'
import { demoLabels, demoProject, demoProjects, loadDemo } from './demo'
import { ExportDialog, saveFile } from './export'
import { validCount, type Project, type Source, type TemplateId } from './model'
import { emptySources, FramePicture } from './pictures'
import * as session from './editor-session'
import * as cloud from './cabinet/session'
import { api, ApiError, cabinetEnabled, cabinetOrigin, retry, stage, type CloudHead, type CloudSnapshot, type Credentials, type Identity } from './cabinet/api'
import { Login, Logout, NewProject, Projects, RenameProject, Transfer } from './cabinet/ui'
import { CabinetIcon, CabinetMenu } from './cabinet/visual'
import cabinetLogo from '../cabinet-handoff/ui/brand/vitrina-logo.png'
import { readHead, readImport } from './storage'
import { demoScreens, editorV2Write, selectableTemplates, templateFor, two } from './templates'
import { TrialControls, TrialFrames, trialProject, useTemplateTry } from './template-try'
import { work } from './worker-client'
import { Editor } from './screens/editor'
import { RejectedFiles } from './screens/frame-controls'
import { Preview } from './screens/preview'
import { Upload } from './screens/upload'
import './style.css'
import './cabinet/style.css'

type View = 'home' | 'catalog' | 'template' | 'upload' | 'editor' | 'preview' | 'projects' | 'new-project'
const descriptions: Record<TemplateId, string> = {
  clean: 'Крупный экран в центре и короткий заголовок над ним.',
  offset: 'Экран смещён к краю, рядом — текстовый блок.',
  detail: 'Увеличенная деталь интерфейса выходит на передний план.',
  frameless: 'Крупный скриншот со скруглением и мягкой тенью.',
  'title-bottom': 'Скриншот сверху, заголовок на цветной плашке снизу.',
}
const statusNames = {
  idle: '', changed: 'Есть несохранённые изменения', saving: 'Сохранение…',
  saved: 'Черновик сохранён', error: 'Черновик не сохранён',
}
const initialPrototype = location.hash === '#prototype'
const accountChannel = cabinetEnabled ? new BroadcastChannel('vitrina:account') : undefined
type Creation = { creationId: string; projectId: string | null }
type CreationAttempt = {
  template: TemplateId; name: string; key: string; account: string; files: readonly Source[]
  project: Project; commitKey: string; staged?: CloudSnapshot
}
const creationStorage = 'vitrina:pending-creation'
function rememberCreation(value?: { account: string; id: string }) {
  try {
    if (value) sessionStorage.setItem(creationStorage, JSON.stringify(value))
    else sessionStorage.removeItem(creationStorage)
  } catch { /* The current tab can still retry with its operation key. */ }
}

function App() {
  const state = useSyncExternalStore(session.subscribe, session.getState)
  const cabinet = useSyncExternalStore(cloud.subscribe, cloud.getState)
  const [view, setView] = useState<View>(initialPrototype ? 'editor' : 'home')
  const [prototype, setPrototype] = useState<Project | null>(initialPrototype ? demoProject : null)
  const [templateId, setTemplateId] = useState<TemplateId>('clean')
  const [demo, setDemo] = useState<ReadonlyMap<string, Source>>(emptySources)
  const [demoError, setDemoError] = useState('')
  const [demoAttempt, setDemoAttempt] = useState(0)
  const [capabilityError, setCapabilityError] = useState('')
  const [capabilityAttempt, setCapabilityAttempt] = useState(0)
  const [checking, setChecking] = useState(true)
  const [selected, setSelected] = useState('')
  const [exporting, setExporting] = useState(false)
  const [auth, setAuth] = useState<Credentials | null>(null)
  const authRef = useRef<Credentials | null>(null)
  const authWork = useRef(new AbortController())
  const [login, setLogin] = useState(false)
  const [loginAttempt, setLoginAttempt] = useState(0)
  const [logout, setLogout] = useState(false)
  const [transfer, setTransfer] = useState(false)
  const [canTransfer, setCanTransfer] = useState(false)
  const [setupTemplate, setSetupTemplate] = useState<TemplateId>('clean')
  const [renaming, setRenaming] = useState(false)
  const [revision, setRevision] = useState(0)
  const [creating, setCreating] = useState(false)
  const trial = useTemplateTry()
  const trialProjects = useMemo(() => new Map(trial.files.length ? selectableTemplates.map(({ id }) =>
    [id as TemplateId, trialProject(id as TemplateId, trial.files)] as const) : []), [trial.files])
  const createAttempt = useRef<CreationAttempt | undefined>(undefined)
  const [creationNotice, setCreationNotice] = useState('')
  const opening = useRef<AbortController | null>(null)
  const emailHint = useRef('')
  const fileInput = useRef<HTMLInputElement>(null)
  const fileContext = useRef<{ frame?: string; rejected?: string }>({})
  const project = prototype ?? state.snapshot?.project
  const sources = prototype ? demo : state.sources
  const currentFrame = project?.frames.find(frame => frame.id === selected) ?? project?.frames[0]
  const step = view === 'upload' ? 1 : view === 'editor' ? 2 : view === 'preview' ? 3 : 0
  const hosted = session.isCloud()
  const projectLabel = hosted ? cabinet.projectName :
    project?.series.appName ? `Проект «${project.series.appName}»` : 'Проект без названия'
  const saveLabel = hosted ? { ...statusNames, saved: 'Все изменения сохранены', error: 'Не удалось сохранить' }[state.status] : statusNames[state.status]
  const cabinetPage = view === 'projects' && Boolean(auth)
  const setupPage = view === 'new-project' && Boolean(auth)
  const cloudStep = hosted && step > 0
  const cloudEditor = cloudStep && view === 'editor'
  const profile = auth?.account.email.split('@')[0] ?? ''

  const setCredentials = (value: Credentials | null) => {
    authWork.current.abort()
    authWork.current = new AbortController()
    opening.current?.abort()
    authRef.current = value
    setAuth(value)
    cloud.updateExportAccount(value)
    if (value) emailHint.current = value.account.email
    else {
      setTransfer(false)
      setExporting(false)
      setRenaming(false)
      if (!createAttempt.current?.files.length) { createAttempt.current = undefined; trial.reset() }
      setView(current => current === 'new-project' ? 'home' : current)
    }
  }
  const onAuthError = useCallback((reason: unknown) => {
    if (!(reason instanceof ApiError) || (reason.status !== 401 && reason.code !== 'AccountChanged')) return
    cloud.pause()
    setCredentials(null)
    setLogin(true)
  }, [])

  useEffect(() => {
    if (!cabinetEnabled || location.origin !== cabinetOrigin) return
    let active = true
    let controller: AbortController | undefined
    const refresh = async (initial: boolean) => {
      controller?.abort()
      const request = controller = new AbortController()
      const previous = authRef.current
      try {
        const identity = await api<Identity>('/session', { signal: request.signal })
        if (!active || request.signal.aborted || authRef.current !== previous) return
        if (previous && (!identity.account || previous.account.id !== identity.account.id)) {
          onAuthError(new ApiError(401, 'SignInRequired'))
        } else if (identity.account && identity.csrf && (!previous || previous.csrf !== identity.csrf) && !cloud.getState().locked) {
          const current = { account: identity.account, csrf: identity.csrf }
          setCredentials(current)
          if (initial && !initialPrototype) {
            setView('projects')
            await recoverCreation(current)
          }
          if (cloud.owner()) void cloud.resume(current)
          if (initial && !session.isCloud() && await readImport(current.account.id)) setTransfer(true)
        }
      } catch { /* The guest workspace remains usable while the cabinet is offline. */ }
    }
    const onFocus = () => void refresh(false)
    void refresh(true)
    window.addEventListener('focus', onFocus)
    accountChannel?.addEventListener('message', onFocus)
    return () => {
      active = false
      controller?.abort()
      window.removeEventListener('focus', onFocus)
      accountChannel?.removeEventListener('message', onFocus)
    }
  }, [onAuthError])

  useEffect(() => {
    if (cabinet.locked) {
      setCredentials(null)
      setLogin(true)
    }
  }, [cabinet.locked])

  useEffect(() => { void session.refreshAvailability() }, [])
  useEffect(() => {
    setCanTransfer(false)
    if (!auth || view !== 'projects') return
    let active = true
    void Promise.all([readHead(), readImport(auth.account.id)]).then(found => {
      if (active) setCanTransfer(found.some(Boolean))
    }).catch(() => {})
    return () => { active = false }
  }, [auth, view, transfer])
  useEffect(() => {
    if (!cabinetEnabled) return
    const updated = () => setRevision(value => value + 1)
    window.addEventListener('vitrina:export-mark', updated)
    return () => window.removeEventListener('vitrina:export-mark', updated)
  }, [])
  useEffect(() => {
    let active = true
    void loadDemo().then(data => { if (active) { setDemo(data); setDemoError('') } })
      .catch(error => { if (active) setDemoError(session.messageFor(error)) })
    return () => { active = false }
  }, [demoAttempt])
  useEffect(() => {
    const abort = new AbortController()
    setChecking(true)
    void work('probe', null, abort.signal, 5).then(() => setCapabilityError(
      navigator.locks && globalThis.indexedDB ? '' : 'Для черновика требуется доступ к IndexedDB и Web Locks.',
    )).catch(error => {
      if (!abort.signal.aborted) setCapabilityError(`${session.messageFor(error)} Проверьте Chrome или Edge.`)
    }).finally(() => { if (!abort.signal.aborted) setChecking(false) })
    return () => abort.abort()
  }, [capabilityAttempt])

  function navigate(next: View) {
    if (next !== 'catalog' && next !== 'template' && next !== 'new-project') trial.reset()
    setView(next)
    window.scrollTo(0, 0)
  }
  const openProject = async (id: string) => {
    const current = authRef.current
    if (!current) throw new ApiError(401, 'SignInRequired')
    opening.current?.abort()
    const controller = new AbortController()
    opening.current = controller
    await cloud.open(id, current, controller.signal)
    session.activate('cloud')
    setSelected('')
    navigate(validCount(cloud.getState().snapshot?.project.frames.length ?? 0) ? 'editor' : 'upload')
  }
  async function recoverCreation(current: Credentials) {
    const signal = authWork.current.signal
    try {
      const saved = JSON.parse(sessionStorage.getItem(creationStorage) ?? 'null') as { account: string; id: string } | null
      if (!saved) return
      if (saved.account !== current.account.id) { rememberCreation(); return }
      const result = await api<Creation>(`/project-creations/${saved.id}`, { signal }, current)
      if (signal.aborted) return
      if (result.projectId) {
        await openProject(result.projectId)
        rememberCreation()
      } else setCreationNotice('Незавершённый проект не опубликован. Выберите исходники снова, чтобы начать создание.')
    } catch { /* The projects list remains available when recovery cannot reach the API. */ }
  }
  const createProject = async (name: string, id: TemplateId) => {
    const current = authRef.current
    if (!current || creating) return
    const signal = authWork.current.signal
    setCreating(true)
    if (createAttempt.current?.template !== id || createAttempt.current.name !== name ||
      createAttempt.current.files !== trial.files || createAttempt.current.account !== current.account.id) {
      createAttempt.current = { template: id, name, key: crypto.randomUUID(), account: current.account.id, files: trial.files,
        project: trialProject(id, trial.files), commitKey: crypto.randomUUID() }
    }
    const attempt = createAttempt.current
    try {
      if (attempt.files.length) {
        const intent = await retry(() => api<Creation>('/project-creations', { method: 'POST', key: attempt.key,
          body: { projectName: name, template: attempt.project.template }, signal }, current), signal)
        rememberCreation({ account: current.account.id, id: intent.creationId })
        let { projectId } = await api<Creation>(`/project-creations/${intent.creationId}`, { signal }, current)
        if (!projectId) {
          attempt.staged ??= await stage(attempt.project, new Map(attempt.files.map(source => [source.id, source])), name,
            { scopeKind: 'project-creation', scopeId: intent.creationId }, current, signal)
          const result = await retry(() => api<Creation>(`/project-creations/${intent.creationId}/commit`,
            { method: 'POST', body: attempt.staged, key: attempt.commitKey, signal }, current), signal)
          projectId = result.projectId
        }
        if (!projectId) throw Error('CreationUnavailable')
        signal.throwIfAborted()
        await openProject(projectId)
        rememberCreation()
        createAttempt.current = undefined
        setCreationNotice('')
        return
      }
      const head = await api<CloudHead>('/projects', { method: 'POST', key: createAttempt.current.key,
        body: { projectName: name, template: { id, version: 1 } }, signal }, current)
      signal.throwIfAborted()
      createAttempt.current = undefined
      cloud.install(head, new Map(), current)
      session.activate('cloud')
      setSelected('')
      navigate('upload')
    } catch (error) {
      if (error instanceof ApiError && error.code === 'AssetsNotReady') attempt.staged = undefined
      if (!signal.aborted) onAuthError(error)
      throw error
    } finally { setCreating(false) }
  }

  const start = async (id: TemplateId) => {
    if (authRef.current) { setSetupTemplate(id); navigate('new-project'); return }
    const accepted = trial.files
    if (await session.start(id, accepted)) { setSelected(''); navigate(validCount(accepted.length) ? 'editor' : 'upload') }
  }
  const showTemplate = (id: TemplateId) => {
    setTemplateId(id)
    trial.setSelected(id)
    navigate('template')
  }
  const restore = async () => {
    if (await session.restore()) {
      setSelected('')
      navigate(validCount(session.getState().snapshot?.project.frames.length ?? 0) ? 'editor' : 'upload')
    }
  }
  const home = async () => {
    if (prototype) {
      setPrototype(null)
      history.replaceState(null, '', location.pathname)
    } else if (step && !(await session.leave())) return
    setExporting(false)
    if (hosted) session.activate('guest')
    navigate(authRef.current ? 'projects' : 'home')
  }
  const signedIn = async (current: Credentials) => {
    if (cloud.owner() && cloud.owner() !== current.account.id && cloud.dirty() &&
      !window.confirm('Войти в другой аккаунт и отказаться от несохранённых правок?')) {
      await api('/auth/logout', { method: 'POST' }, current).catch(() => {})
      setLoginAttempt(value => value + 1)
      return
    }
    setCredentials(current)
    accountChannel?.postMessage('changed')
    setLogin(false)
    if (cloud.owner() === current.account.id) {
      void cloud.resume(current)
      return
    }
    if (cloud.owner()) cloud.discard()
    session.activate('guest')
    setPrototype(null)
    if (createAttempt.current?.account === current.account.id && createAttempt.current.files.length) {
      setSetupTemplate(createAttempt.current.template)
      navigate('new-project')
      return
    }
    createAttempt.current = undefined
    navigate('projects')
    const signal = authWork.current.signal
    await recoverCreation(current)
    if (session.isCloud() || signal.aborted) return
    try {
      const found = (await readImport(current.account.id)) || (await readHead())
      if (!signal.aborted && found) setTransfer(true)
    } catch { /* The transfer action remains available. */ }
  }

  const signOut = async (withSave: boolean) => {
    const current = authRef.current
    if (!current) return
    if (withSave) {
      await cloud.save(true)
      if (cloud.dirty()) throw new ApiError(503, 'SaveFailed')
    }
    await api('/auth/logout', { method: 'POST' }, current)
    cloud.discard()
    cloud.updateExportAccount(null, true)
    session.activate('guest')
    createAttempt.current = undefined
    rememberCreation()
    setCreationNotice('')
    setCredentials(null)
    setLogout(false)
    accountChannel?.postMessage('changed')
    void session.refreshAvailability()
    navigate('home')
  }
  function choose(frame?: string, rejected?: string) {
    if (!fileInput.current || state.importing) return
    fileContext.current = { frame, rejected }
    fileInput.current.multiple = !frame
    fileInput.current.click()
  }
  const move = (id: string, to: number) => void session.command({ type: 'move', id, to })
  const template = templateFor(templateId)
  const demoErrorPanel = demoError && <p className="alert">{demoError} <button onClick={() => setDemoAttempt(x => x + 1)}>Повторить</button></p>
  const loginDialog = login && <Login key={loginAttempt} emailHint={cabinet.locked ? emailHint.current : ''}
    close={() => setLogin(false)} onSuccess={value => void signedIn(value)} />

  if (hosted && cabinet.locked) return <main className="shell public-page cabinet">
    <h1>Войдите снова</h1>
    <p className="lede">Сеанс завершился. Чтобы продолжить работу, войдите в исходный аккаунт.</p>
    <div className="actions">
      <button className="primary" onClick={() => setLogin(true)}>Войти</button>
      <button onClick={() => void home()}>Вернуться на главную</button>
    </div>{loginDialog}
  </main>

  const cabinetLayout = cabinetPage || setupPage || cloudStep
  return <div className={cabinetLayout ? 'cabinet-layout' : undefined}>
    <header className={`topbar ${cloudEditor ? 'cabinet-editor-header' : setupPage ? 'cabinet-new-header' : ''}`}>
      <div className="brand-group"><button className="brand plain" aria-label="Витрина, главная" onClick={home} disabled={creating}><img src={cabinetLayout ? cabinetLogo : logo} alt="Витрина" /></button>
        {(cloudStep || setupPage) && <button className="plain cabinet-back" onClick={home} disabled={creating}><CabinetIcon name="arrow-left" />Мои проекты</button>}</div>
      {cloudEditor || setupPage ? null : step ? <nav className="steps" aria-label="Этапы проекта">
        {(['Загрузка', 'Редактор', 'Предпросмотр'] as const).map((label, index) =>
          <button key={label} aria-current={step === index + 1 ? 'step' : undefined}
            className={step === index + 1 ? 'active' : ''} disabled={!project || (index === 0 && Boolean(prototype)) ||
              (index > 0 && !validCount(project.frames.length))} onClick={() => {
              void session.save()
              navigate((['upload', 'editor', 'preview'] as const)[index])
            }}><span>{step > index + 1 ? '✓' : index + 1}</span>{label}</button>,
        )}
      </nav> : <nav className="nav" aria-label="Навигация">
        {!cabinetPage && <>
          <button className={view === 'home' ? 'active' : ''} onClick={() => navigate('home')}>Главная</button>
          <button className={view === 'catalog' || view === 'template' ? 'active' : ''} onClick={() => navigate('catalog')}>Шаблоны</button>
        </>}
        {auth && <button className={view === 'projects' ? 'active' : ''} aria-current={cabinetPage ? 'page' : undefined}
          onClick={() => navigate('projects')}>Мои проекты</button>}
      </nav>}
      <div className="header-end">
        {step ? view === 'editor' ? <>
          {prototype ? <small>Демо «Пункт»</small> : <div className={`cabinet-save ${state.status}`}>
            <small className={`save-status ${state.status}`} role={state.status === 'error' && hosted ? 'alert' : 'status'}
              title={cloudEditor && state.storageError ? state.storageError : undefined}>
              {cloudEditor && state.status === 'saving' && <span className="cabinet-saving-spinner" aria-hidden="true" />}
              {cloudEditor && state.status === 'error' && <CabinetIcon name="warning" />}{saveLabel}
            </small>
            {cloudEditor && state.storageError && !cabinet.conflict &&
              <button onClick={() => void session.save(true)}>Повторить</button>}
          </div>}
          <button className="dark" disabled={!project || !validCount(project.frames.length)} onClick={() => { void session.save(); navigate('preview') }}>
            Предпросмотр{cloudEditor && <CabinetIcon name="arrow-right" />}</button>
        </> : <strong>{projectLabel}</strong> : <>
          {cabinetEnabled && !auth && <button className="primary" onClick={() => setLogin(true)}>Войти</button>}
          {auth && <CabinetMenu className="account-menu" label="Профиль" summary={<>
            <span className="profile-avatar">{profile[0]?.toLocaleUpperCase('ru')}</span>
            <span className="profile-label">{profile}</span><CabinetIcon name="select" />
          </>}>
            <p className="profile-email">{auth.account.email}</p>
            {canTransfer && <button onClick={() => setTransfer(true)}>Перенести локальный черновик</button>}
            <button onClick={() => setLogout(true)} disabled={creating}>Выйти</button>
          </CabinetMenu>}
          {!setupPage && <button className={auth ? 'primary' : undefined} disabled={checking || Boolean(capabilityError) || state.busy || creating}
            onClick={() => start('clean')}>{cabinetPage ? <CabinetIcon name="add" /> : '＋ '}Новый проект</button>}
        </>}
      </div>
    </header>

    {capabilityError && <div className="alert shell" role="alert">{capabilityError} <button onClick={() => setCapabilityAttempt(x => x + 1)}>Повторить проверку</button></div>}
    {state.notice && <div className="notice shell">
      <span role="status">{state.notice}</span>
      {state.notice.includes('другой вкладке') && <>
        <button onClick={() => void session.takeEditing().then(success => {
          if (success && step) navigate(validCount(session.getState().snapshot?.project.frames.length ?? 0) ? 'editor' : 'upload')
        })}>Взять редактирование</button>
        {state.available && !step && <button onClick={restore}>Открыть сохранённую серию</button>}
      </>}
    </div>}
    {state.storageError && <div className={`alert shell ${cloudEditor && !cabinet.conflict ? 'cabinet-save-details' : ''}`}>
      <span role="alert">{state.storageError}</span>
      {state.status === 'error' && !hosted && <><button onClick={() => void session.save(true)}>Повторить сохранение</button>
        <button onClick={() => void session.clearHistory()}>Очистить историю</button></>}
      {hosted ? cabinet.conflict ? <>
        <button onClick={() => void restore()}>Открыть сохранённую версию</button>
        <button disabled={state.busy} onClick={() => void cloud.fork().then(success => {
          if (success) navigate(validCount(cloud.getState().snapshot?.project.frames.length ?? 0) ? 'editor' : 'upload')
        })}>Сохранить мои правки как новый проект</button>
      </> : !cloudEditor && <button onClick={() => void session.save(true)}>Повторить сохранение</button> :
        <button onClick={restore}>{state.status === 'error' ? 'Перечитать черновик' : 'Повторить открытие'}</button>}
    </div>}
    {view === 'projects' && auth && <Projects auth={auth} seed={revision} open={openProject} create={() => start('clean')}
      catalog={() => navigate('catalog')} onAuthError={onAuthError} />}
    {view === 'projects' && !auth && <main className="shell public-page"><h1>Мои проекты</h1>
      <button className="primary" onClick={() => setLogin(true)}>Войти</button></main>}
    {creationNotice && cabinetPage && <div className="notice shell">
      <span role="status">{creationNotice}</span>
      <button onClick={() => { setCreationNotice(''); navigate('catalog') }}>Вернуться к примерке</button>
    </div>}
    {setupPage && <NewProject initialTemplate={setupTemplate} initialName={createAttempt.current?.name} descriptions={descriptions} submit={createProject}
      tryTemplates={editorV2Write ? () => navigate('catalog') : undefined}
      preview={id => trialProjects.has(id) ? <TrialFrames project={trialProjects.get(id)!} files={trial.files} count={1} />
        : <DemoFrames project={demoProjects[id]} sources={demo} count={3} />}>
      {demoErrorPanel}
    </NewProject>}

    {view === 'home' && <main className="home shell">
      <div className="home-copy">
        <p className="eyebrow">Для Android-приложений</p>
        <h1>Скриншоты<br />для RuStore</h1>
        <p className="lede">Оформите экраны приложения в единую серию и скачайте её для карточки в магазине.</p>
        <div className="actions">
          <button className="primary" disabled={checking || Boolean(capabilityError) || state.busy} onClick={() => start('clean')}>Загрузить скриншоты</button>
          <button onClick={() => navigate('catalog')}>Выбрать шаблон</button>
          {state.available && !auth && <button onClick={restore}>Продолжить черновик</button>}
        </div>
        <p className="workflow">Шаблон → Исходники → Редактор → ZIP</p>
      </div>
      <section className="demo-board" aria-label="Пример серии Пункт">
        <div className="board-heading"><strong><img src={punktIcon} alt="" /> Пункт · Планировщик задач</strong><small>ПРИМЕР СЕРИИ</small></div>
        <div className="board-section originals">
          <div className="board-heading"><strong>До · Экраны приложения</strong><small>5 ИСХОДНИКОВ</small></div>
          <div className="five">{demoScreens.map((url, i) => <img src={url} alt={demoLabels[i]} key={url} />)}</div>
        </div>
        <div className="board-section">
          <div className="board-heading"><strong>После · Серия для RuStore</strong><small>ЧИСТЫЙ ФОКУС</small></div>
          <DemoFrames sources={demo} />
          {demoErrorPanel}
        </div>
        <div className="board-heading"><small>1080 × 1920 px</small><small>PNG / JPG</small></div>
      </section>
    </main>}

    {view === 'catalog' && <main className="shell public-page">
      <p className="eyebrow">Библиотека</p>
      <h1>Шаблоны серий</h1>
      <p className="lede">Сравните композиции на примере планировщика «Пункт».</p>
      {editorV2Write && <TrialControls trial={trial} />}
      <div className="catalog">
        {selectableTemplates.map(item => {
          const id = item.id as TemplateId
          return <article className="template-card" key={id}>
            <div className={`template-art ${id}`}>{trialProjects.has(id) ? <TrialFrames project={trialProjects.get(id)!} files={trial.files} count={1} />
              : <DemoFrames project={demoProjects[id]} sources={demo} count={3} />}</div>
            <div className="template-copy">
              <h2>{trial.files.length ? <button className="plain template-title-link" onClick={() => showTemplate(id)}>{item.name}</button>
                : item.name}</h2><p>{descriptions[id]}</p>
              <div><small>{trial.files.length || 5} КАДРОВ · 9∶16</small><button disabled={trial.busy} onClick={() => {
                if (trial.files.length) { void start(id); return }
                showTemplate(id)
              }}>{trial.files.length ? validCount(trial.files.length) ? 'Открыть в редакторе' : 'Продолжить загрузку'
                : 'Смотреть шаблон'}</button></div>
            </div>
          </article>
        })}
      </div>
      {trial.files.length > 0 && <section className="trial-preview">
            <div className="board-heading"><h2>Примерка серии</h2><select aria-label="Шаблон примерки" value={trial.selected}
          onChange={event => trial.setSelected(event.target.value as TemplateId)}>
          {selectableTemplates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></div>
        <TrialFrames key={trial.selected} project={trialProjects.get(trial.selected)!} files={trial.files} />
      </section>}
      {demoErrorPanel}
    </main>}

    {view === 'template' && <main className="shell public-page">
      <button className="plain back" onClick={() => navigate('catalog')}>← Все шаблоны</button>
      <div className="page-heading"><div><h1>{template.name}</h1><p className="lede">{descriptions[templateId]}</p></div>
        <button className="primary" disabled={checking || Boolean(capabilityError) || state.busy || creating}
          onClick={() => start(templateId)}>Использовать шаблон</button>
      </div>
      <section className="demo-board template-board">
        <div className="board-heading"><strong>Пример серии · Пункт</strong><small>5 КАДРОВ</small></div>
        <div className="stage">{trialProjects.has(templateId) ? <TrialFrames project={trialProjects.get(templateId)!} files={trial.files} />
          : <DemoFrames project={demoProjects[templateId]} sources={demo} label />}</div>
        {demoErrorPanel}
      </section>
      <p className="caption">Вертикальная серия　 1080 × 1920 px　 PNG / JPG</p>
    </main>}

    {view === 'upload' && project && <Upload hosted={hosted} project={project} sources={sources} rejected={state.rejected}
      importing={state.importing} choose={choose} move={move}
      onContinue={() => { setSelected(project.frames[0].id); navigate('editor') }}>
      {state.available && state.status === 'idle' && <button onClick={restore}>Вернуться к сохранённому черновику</button>}
      {saveLabel && (!hosted || state.status !== 'saved') && <small className={`save-status ${state.status}`} role="status">{saveLabel}</small>}
    </Upload>}

    {view === 'editor' && project && <Editor project={project} sources={sources} frame={currentFrame} projectName={hosted ? projectLabel : undefined}
      onRename={cloudEditor && auth ? () => setRenaming(true) : undefined}
      onUpload={cloudEditor ? () => { void session.save(); navigate('upload') } : undefined}
      select={setSelected} prototype={Boolean(prototype)} importing={state.importing} choose={choose} move={move}
      undo={Boolean(state.snapshot?.past.length) || state.status === 'changed'} redo={Boolean(state.snapshot?.future.length)}>
      {state.rejected.length > 0 && <RejectedFiles entries={state.rejected} choose={choose} />}
      {prototype && <>
        <button onClick={() => {
          if (!currentFrame) return
          const source = demo.get(currentFrame.sourceId)
          if (!source) return
          const index = project.frames.indexOf(currentFrame)
          void work('encode', { target: { project, frame: currentFrame, source, index }, format: 'png' })
            .then(result => { if (result.blob) saveFile(result.blob, `${two(index + 1)}-clean-prototype.png`) })
        }}>Скачать PNG кадра</button>
        <p className="caption">Типографика версии 1 · Noto Sans и Noto Sans Mono</p>
      </>}
    </Editor>}

    {view === 'preview' && project && <Preview project={project} sources={sources} prototype={Boolean(prototype)}
      onEdit={() => navigate('editor')} onExport={() => { void session.save(); setExporting(true) }} />}
    {view !== 'editor' && <footer className="shell footer"><strong>Витрина</strong><span>{step && !hosted ? projectLabel : 'Скриншоты для RuStore'}</span></footer>}
    {exporting && project && <ExportDialog project={project} sources={sources} onClose={() => setExporting(false)}
      unsaved={hosted && cloud.dirty()} onDownload={hosted ? cloud.downloaded : undefined}
      onFormat={format => {
        if (prototype) setPrototype({ ...prototype, series: { ...prototype.series, exportFormat: format } })
        else void session.command({ type: 'format', value: format })
      }} onFrame={id => { setExporting(false); setSelected(id); navigate('editor') }} />}

    <input type="file" ref={fileInput} hidden aria-label="Исходные скриншоты" accept="image/png,image/jpeg,.png,.jpg,.jpeg"
      multiple onChange={event => {
        const { frame, rejected } = fileContext.current
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        void session.importFiles(frame ? files.slice(0, 1) : files, frame, rejected)
      }} />
    {loginDialog}
    {auth && renaming && cloudEditor && <RenameProject initialName={projectLabel} close={() => setRenaming(false)}
      submit={name => { cloud.rename(name); setRenaming(false) }} />}
    {logout && auth && <Logout dirty={cloud.dirty()} run={signOut} close={() => setLogout(false)} />}
    {transfer && auth && view === 'projects' && <Transfer auth={auth} close={() => setTransfer(false)} open={openProject} onAuthError={onAuthError} />}
  </div>
}

function DemoFrames({ sources, project = demoProject, count = 5, label = false }: {
  sources: ReadonlyMap<string, Source>; project?: Project; count?: number; label?: boolean
}) {
  return <div className={count === 5 ? 'five' : 'three'}>{project.frames.slice(0, count).map((frame, index) => {
    const source = sources.get(frame.sourceId)
    return <figure key={frame.id}>
      {source ? <FramePicture target={{ project, frame, source, index }} /> : <div className="frame-placeholder" />}
      {label && <figcaption>{two(index + 1)} · {demoLabels[index]}</figcaption>}
    </figure>
  })}</div>
}

createRoot(document.getElementById('root')!).render(<App />)
