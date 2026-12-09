import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import logo from '../assets/brand/vitrina-logo.png'
import punktIcon from '../assets/brand/punkt-icon.png'
import { demoLabels, demoProject, demoProjects, loadDemo } from './templates/demo'
import { ExportDialog, saveFile } from './export/export'
import { canEditProject, outputCount, validCount, type Project, type Source, type TemplateId } from './model'
import { outputFrames } from './templates/output-frames'
import { useWorkspaceNavigation, type View, type ExportCorrection } from './workspace-navigation'
import { addTarget, type ImportTarget } from './editor/import-batch'
import { isV3Template } from './templates/template-registry'
import { emptySources, FramePicture } from './rendering/pictures'
import * as session from './editor/editor-session'
import * as cloud from './cabinet/session'
import { api, ApiError, cabinetEnabled, cabinetOrigin, type Credentials } from './cabinet/api'
import { useProjectCreation } from './cabinet/project-creation'
import { accountChannel, useCabinetIdentity, useCabinetOpening } from './cabinet/connection'
import { Login, Logout, NewProject, Projects, RenameProject, Transfer } from './cabinet/ui'
import { CabinetIcon, CabinetMenu } from './cabinet/visual'
import cabinetLogo from '../assets/cabinet/brand/vitrina-logo.png'
import { readHead, readImport } from './storage'
import { demoScreens, editorV2Write, selectableTemplates, templateFor, two, v3CatalogUrl } from './templates/templates'
import { TrialAssignments, TrialControls, TrialFrames, trialProject, useTemplateTry } from './templates/template-try'
import { work } from './rendering/worker-client'
import { Editor } from './screens/editor'
import { RejectedFiles } from './editor/frame-controls'
import { Preview } from './screens/preview'
import { SeriesTexts, useNarrowSeriesTexts } from './screens/series-texts'
import { Upload } from './screens/upload'
import './style.css'
import './cabinet/style.css'
import './screens/editor-audit.css'

const descriptions: Record<TemplateId, string> = {
  clean: 'Крупный экран в центре и короткий заголовок над ним.',
  offset: 'Экран смещён к краю, рядом — текстовый блок.',
  detail: 'Увеличенная деталь интерфейса выходит на передний план.',
  frameless: 'Крупный скриншот со скруглением и мягкой тенью.',
  'title-bottom': 'Скриншот сверху, заголовок на цветной плашке снизу.',
  'red-ribbon': 'Красная лента проходит через стыки, наклонённый телефон целиком виден в четвёртом кадре.',
  'soft-diagonal': 'Наклонённый телефон объединяет два первых кадра.',
  geometry: 'Общий телефон между вторым и третьим кадрами на геометрическом фоне.',
  'gradient-collection': 'Типографическая обложка, фронтальные экраны и телефон в перспективе.',
  'acid-accent': 'Контрастные фоны, общая волна и заголовки с Lora.',
  panorama: 'Три телефона на общем холсте с непрерывной композицией.',
  'neon-events': 'Тёмный фон, неоновые акценты и смартфоны в перспективе.',
}
const statusNames = {
  idle: '', changed: 'Есть несохранённые изменения', saving: 'Сохранение…',
  saved: 'Черновик сохранён', error: 'Черновик не сохранён',
}
const initialPrototype = location.hash === '#prototype'
function App() {
  const state = useSyncExternalStore(session.subscribe, session.getState)
  const cabinet = useSyncExternalStore(cloud.subscribe, cloud.getState)
  const navigation = useWorkspaceNavigation(initialPrototype ? 'editor' : 'home')
  const { view, selected, setSelected, exporting, correction: exportCorrection, returnToExport } = navigation
  const [prototype, setPrototype] = useState<Project | null>(initialPrototype ? demoProject : null)
  const [templateId, setTemplateId] = useState<TemplateId>('clean')
  const [demo, setDemo] = useState<ReadonlyMap<string, Source>>(emptySources)
  const [demoError, setDemoError] = useState('')
  const [demoAttempt, setDemoAttempt] = useState(0)
  const [capabilityError, setCapabilityError] = useState('')
  const [capabilityAttempt, setCapabilityAttempt] = useState(0)
  const [checking, setChecking] = useState(true)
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
  const [projectOrder, setProjectOrder] = useState<'asc' | 'desc'>('desc')
  const restoreCreateFocus = useRef(false)
  const createCard = useRef<HTMLButtonElement | null>(null)
  const focusCreateCard = useCallback((button: HTMLButtonElement | null) => {
    createCard.current = button
    if (button && !button.disabled && !button.closest('[hidden]') && restoreCreateFocus.current) {
      restoreCreateFocus.current = false
      button.focus()
    }
  }, [])
  useEffect(() => {
    if (view === 'projects') focusCreateCard(createCard.current)
  }, [view, checking, focusCreateCard])
  const trial = useTemplateTry()
  const trialProjects = useMemo(() => new Map(trial.files.length ? selectableTemplates.map(({ id }) =>
    [id as TemplateId, trialProject(id as TemplateId, trial.files, trial.settings[id as TemplateId])] as const) : []), [trial.files, trial.settings])
  const creation = useProjectCreation()
  const { creating } = creation
  const emailHint = useRef('')
  const fileInput = useRef<HTMLInputElement>(null)
  const fileContext = useRef<{ target: ImportTarget; retryId?: string; projectId?: string } | null>(null)
  const project = prototype ?? state.snapshot?.project
  const sources = prototype ? demo : state.sources
  const currentFrame = project?.frames.find(frame => frame.id === selected) ?? project?.frames[0]
  const textsPage = view === 'series-texts'
  const narrowTexts = useNarrowSeriesTexts()
  const editorStep = view === 'editor' || textsPage
  const step = view === 'upload' ? 1 : editorStep ? 2 : view === 'preview' ? 3 : 0
  const hosted = session.isCloud()
  const projectLabel = hosted ? cabinet.projectName :
    project?.series.appName ? `Проект «${project.series.appName}»` : 'Проект без названия'
  const saveLabel = hosted ? { ...statusNames, saved: 'Все изменения сохранены', error: 'Не удалось сохранить' }[state.status] : statusNames[state.status]
  const cabinetPage = view === 'projects' && Boolean(auth)
  const setupPage = view === 'new-project' && Boolean(auth)
  const cloudStep = hosted && step > 0
  const cloudEditor = cloudStep && editorStep
  const textTargets = textsPage && project ? outputFrames(project, sources) : []
  const activeTextTarget = textTargets.find(target => target.frame.id === selected) ?? textTargets[0]
  const profile = auth?.account.email.split('@')[0] ?? ''

  const { openProject, abortOpening } = useCabinetOpening(() => authRef.current, () => {
    session.activate('cloud')
    setSelected('')
    navigate(canEditProject(cloud.getState().snapshot?.project) ? 'editor' : 'upload')
  })

  const setCredentials = (value: Credentials | null) => {
    authWork.current.abort()
    authWork.current = new AbortController()
    abortOpening()
    const { hasFiles, discardedFiles } = creation.accountChanged(value?.account.id)
    if (discardedFiles || (!value && !hasFiles)) trial.reset()
    authRef.current = value
    setAuth(value)
    cloud.updateExportAccount(value)
    if (value) emailHint.current = value.account.email
    else {
      restoreCreateFocus.current = false
      setTransfer(false)
      navigation.resetExport()
      setRenaming(false)
    }
  }
  const onAuthError = useCallback((reason: unknown) => {
    if (!(reason instanceof ApiError) || (reason.status !== 401 && reason.code !== 'AccountChanged')) return
    cloud.pause()
    setCredentials(null)
    setLogin(true)
  }, [])

  useCabinetIdentity(() => authRef.current, async (current, initial) => {
    setCredentials(current)
    const signal = authWork.current.signal
    if (initial && !initialPrototype) {
      navigation.show('projects')
      await creation.recover(current, signal, openProject)
    }
    if (signal.aborted) return
    if (cloud.owner()) void cloud.resume(current)
    if (initial && !session.isCloud() && await readImport(current.account.id) && !signal.aborted) setTransfer(true)
  }, onAuthError)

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

  function navigate(next: View, correction?: ExportCorrection) {
    if (next === 'editor' || next === 'upload' || next === 'home') restoreCreateFocus.current = false
    if (next !== 'catalog' && next !== 'template' && next !== 'new-project') trial.reset()
    navigation.show(next, correction)
  }
  function backFromTexts() {
    if (activeTextTarget) setSelected(activeTextTarget.frame.id)
    void session.save()
    navigate('editor', exportCorrection)
  }
  const createProject = async (name: string, id: TemplateId) => {
    const current = authRef.current
    if (!current) return
    const signal = authWork.current.signal
    try {
      await creation.create(name, trialProjects.get(id) ?? trialProject(id, trial.files), trial.files, current, signal, async (result, signal) => {
        if ('projectId' in result) return openProject(result.projectId, signal)
        cloud.install(result.head, new Map(), current)
        session.activate('cloud')
        setSelected('')
        navigate('upload')
      })
    } catch (error) {
      if (!signal.aborted) onAuthError(error)
      throw error
    }
  }

  const start = async (id: TemplateId) => {
    if (authRef.current) { setSetupTemplate(id); navigate('new-project'); return }
    const accepted = trial.files
    if (await session.start(id, accepted, trial.settings[id])) { setSelected(''); navigate(canEditProject(session.getState().snapshot?.project) ? 'editor' : 'upload') }
  }
  const showTemplate = (id: TemplateId) => {
    setTemplateId(id)
    trial.setSelected(id)
    navigate('template')
  }
  const restore = async () => {
    if (await session.restore()) {
      setSelected('')
      navigate(canEditProject(session.getState().snapshot?.project) ? 'editor' : 'upload')
    }
  }
  const home = async () => {
    if (prototype) {
      setPrototype(null)
      history.replaceState(null, '', location.pathname)
    } else if (step && !(await session.leave())) return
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
    const pending = creation.pending(current.account.id)
    if (pending?.hasFiles) {
      setSetupTemplate(pending.template)
      navigate('new-project')
      return
    }
    navigate('projects')
    const signal = authWork.current.signal
    await creation.recover(current, signal, openProject)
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
    creation.reset()
    setCredentials(null)
    setLogout(false)
    accountChannel?.postMessage('changed')
    void session.refreshAvailability()
    navigate('home')
  }
  function choose(target: ImportTarget = addTarget, retryId?: string) {
    if (!fileInput.current || state.importing) return
    fileContext.current = { target, retryId, projectId: project?.id }
    fileInput.current.multiple = target.kind === 'add'
    fileInput.current.click()
  }
  const move = (id: string, to: number) => void session.command({ type: 'move', id, to })
  const template = templateFor(templateId)
  const cover = (id: TemplateId) => trialProjects.has(id) ?
    <TrialFrames project={trialProjects.get(id)!} files={trial.files} count={1} /> :
    isV3Template(id) ? <img className="v3-catalog-cover" src={v3CatalogUrl(id)} alt="" /> :
      <DemoFrames project={demoProjects[id]} sources={demo} count={3} />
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
  const guestTemplates = !auth && (view === 'catalog' || view === 'template')
  const saveStatus = <div className={`cabinet-save ${state.status}`}>
    <small className={`save-status ${state.status}`} role={state.status === 'error' && hosted ? 'alert' : 'status'}
      title={cloudEditor && state.storageError ? state.storageError : undefined}>
      {cloudEditor && state.status === 'saving' && <span className="cabinet-saving-spinner" aria-hidden="true" />}
      {cloudEditor && state.status === 'error' && <CabinetIcon name="warning" />}{saveLabel}
    </small>
    {cloudEditor && state.storageError && !cabinet.conflict &&
      <button onClick={() => void session.save(true)}>Повторить</button>}
  </div>
  return <div className={setupPage ? 'cabinet-layout cabinet-setup-layout' : cabinetLayout ? 'cabinet-layout' : guestTemplates ? 'guest-template-layout' : undefined}>
    <header className={`topbar ${cabinetPage ? 'cabinet-list-header' : cloudEditor ? 'cabinet-editor-header' : setupPage ? 'cabinet-new-header' : ''}${textsPage ? ' series-text-topbar' : ''}${editorStep ? ' work-topbar' : step === 3 ? ' preview-topbar' : ''}`}>
      <div className="brand-group"><button className="brand plain" aria-label="Витрина, главная" onClick={home} disabled={creating}><img src={cabinetLayout ? cabinetLogo : logo} alt="Витрина" /></button>
        {(cloudStep || setupPage) && <button className="plain cabinet-back" onClick={home} disabled={creating}><CabinetIcon name="arrow-left" />Мои проекты</button>}</div>
      {cloudEditor || setupPage ? null : step ? <nav className="steps" aria-label="Этапы проекта">
        {(['Загрузка', 'Редактор', 'Предпросмотр'] as const).map((label, index) =>
          <button key={label} aria-current={step === index + 1 ? 'step' : undefined}
            className={step === index + 1 ? 'active' : ''} disabled={!project || (index === 0 && Boolean(prototype)) ||
              (index > 0 && !canEditProject(project))} onClick={() => {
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
        {step ? editorStep ? <>
          {prototype ? <small>Демо «Пункт»</small> : !narrowTexts && saveStatus}
          {exportCorrection && <button className="primary desktop-export-return" onClick={returnToExport}>Назад к экспорту</button>}
          <button className="dark" disabled={!canEditProject(project)} onClick={() => { void session.save(); navigate('preview') }}>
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
          {!setupPage && !cabinetPage && <button className={auth ? 'primary' : undefined} disabled={checking || Boolean(capabilityError) || state.busy || creating}
            onClick={() => start('clean')}>＋ Новый проект</button>}
        </>}
      </div>
      {textsPage && narrowTexts && activeTextTarget && <button className="series-text-back mobile-text-return" type="button"
        aria-label={`К редактированию кадра ${two(activeTextTarget.index + 1)}`} onClick={backFromTexts}>
        <CabinetIcon name="arrow-left" />К кадру {two(activeTextTarget.index + 1)}
      </button>}
    </header>

    {editorStep && exportCorrection && <div className="mobile-export-return">
      <button className="primary" onClick={returnToExport}>Назад к экспорту</button>
    </div>}

    {capabilityError && <div className="alert shell" role="alert">{capabilityError} <button onClick={() => setCapabilityAttempt(x => x + 1)}>Повторить проверку</button></div>}
    {state.notice && <div className="notice shell">
      <span role="status">{state.notice}</span>
      {state.notice.includes('другой вкладке') && <>
        <button onClick={() => void session.takeEditing().then(success => {
          if (success && step) navigate(canEditProject(session.getState().snapshot?.project) ? 'editor' : 'upload')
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
          if (success) navigate(canEditProject(cloud.getState().snapshot?.project) ? 'editor' : 'upload')
        })}>Сохранить мои правки как новый проект</button>
      </> : !cloudEditor && <button onClick={() => void session.save(true)}>Повторить сохранение</button> :
        <button onClick={restore}>{state.status === 'error' ? 'Перечитать черновик' : 'Повторить открытие'}</button>}
    </div>}
    {auth && (cabinetPage || (setupPage && restoreCreateFocus.current)) && <Projects auth={auth} seed={revision} open={openProject}
      hidden={setupPage}
      create={() => { restoreCreateFocus.current = true; void start('clean') }} createRef={focusCreateCard}
      createDisabled={checking || Boolean(capabilityError) || state.busy || creating}
      order={projectOrder} changeOrder={() => setProjectOrder(order => order === 'desc' ? 'asc' : 'desc')} onAuthError={onAuthError} />}
    {view === 'projects' && !auth && <main className="shell public-page"><h1>Мои проекты</h1>
      <button className="primary" onClick={() => setLogin(true)}>Войти</button></main>}
    {creation.notice && cabinetPage && <div className="notice shell">
      <span role="status">{creation.notice}</span>
      <button onClick={() => { creation.dismissNotice(); navigate('catalog') }}>Вернуться к примерке</button>
    </div>}
    {setupPage && auth && <NewProject initialTemplate={setupTemplate} initialName={creation.pending(auth.account.id)?.name} descriptions={descriptions} submit={createProject}
      tryTemplates={editorV2Write ? () => navigate('catalog') : undefined}
      preview={cover}>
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
            <div className={`template-art ${id}`}>{cover(id)}</div>
            <div className="template-copy">
              <h2>{trial.files.length ? <button className="plain template-title-link" onClick={() => showTemplate(id)}>{item.name}</button>
                : item.name}</h2><p>{descriptions[id]}</p>
              <div><small>{outputCount(trialProjects.get(id) ?? demoProjects[id])} КАДРОВ · 9∶16</small><button disabled={trial.busy} onClick={() => {
                if (trial.files.length) { void start(id); return }
                showTemplate(id)
              }}>{trial.files.length ? (isV3Template(id) || validCount(trial.files.length)) ? 'Открыть в редакторе' : 'Продолжить загрузку'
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
        <TrialAssignments project={trialProjects.get(trial.selected)!} trial={trial} />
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
        <div className="board-heading"><strong>{trialProjects.has(templateId) ? 'Ваша примерка' : 'Пример серии · Пункт'}</strong>
          <small>{outputCount(trialProjects.get(templateId) ?? demoProjects[templateId])} КАДРОВ</small></div>
        <div className="stage">{trialProjects.has(templateId) ? <TrialFrames project={trialProjects.get(templateId)!} files={trial.files} />
          : <DemoFrames project={demoProjects[templateId]} sources={demo} label />}</div>
        {trialProjects.has(templateId) && <TrialAssignments project={trialProjects.get(templateId)!} trial={trial} />}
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

    {view === 'editor' && project && <Editor project={project} sources={sources} frame={currentFrame} selected={selected} projectName={hosted ? projectLabel : undefined}
      mobile={narrowTexts} status={saveStatus} requestSlot={exportCorrection && 'slot' in exportCorrection ? exportCorrection.slot : undefined}
      chooseSlot={(frame, slot) => choose(frame ? { kind: 'replace', frameId: frame } : slot === undefined ? addTarget : {
        kind: 'slot', key: slot, template: project.template.id, count: outputCount(project), projectId: project.id,
      })}
      onTexts={() => { void session.save(); navigate('series-texts') }}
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

    {textsPage && activeTextTarget && <SeriesTexts targets={textTargets} active={activeTextTarget} select={setSelected} back={backFromTexts}
      requestedField={exportCorrection && 'text' in exportCorrection ? exportCorrection.text : undefined}
      name={hosted ? projectLabel : project?.series.appName || 'Серия без названия'} status={saveStatus} narrow={narrowTexts}
      disabled={state.importing || state.busy} undo={Boolean(state.snapshot?.past.length) || state.status === 'changed'}
      redo={Boolean(state.snapshot?.future.length)} />}

    {view === 'preview' && project && <Preview project={project} sources={sources} prototype={Boolean(prototype)}
      exportButton={navigation.exportButton} firstAssignment={navigation.firstAssignment} onAssignment={slot => {
        setSelected(`output-${slot.tiles[0]}`)
        navigate('editor', { slot: slot.key })
      }}
      onEdit={() => navigate('editor')} onExport={navigation.openExport} />}
    {!editorStep && !setupPage && <footer className="shell footer"><strong>Витрина</strong><span>{step && !hosted ? projectLabel : 'Скриншоты для RuStore'}</span></footer>}
    {exporting && project && <ExportDialog project={project} sources={sources} onClose={navigation.closeExport}
      unsaved={hosted && cloud.dirty()} onDownload={hosted ? cloud.downloaded : undefined}
      onFormat={format => {
        if (prototype) setPrototype({ ...prototype, series: { ...prototype.series, exportFormat: format } })
        else void session.command({ type: 'format', value: format })
      }} onFrame={id => { setSelected(id); navigate('editor') }}
      onText={(id, text) => { setSelected(id); navigate('series-texts', { text: { ...text, frameId: id } }) }} />}

    <input type="file" ref={fileInput} hidden aria-label="Исходные скриншоты" accept="image/png,image/jpeg,.png,.jpg,.jpeg"
      multiple onChange={event => {
        const { target, retryId, projectId } = fileContext.current ?? { target: addTarget, projectId: project?.id }
        fileContext.current = null
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (project?.id === projectId) void session.importFiles(target.kind === 'add' ? files : files.slice(0, 1), target, retryId)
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
  const v3 = isV3Template(project.template.id)
  return <div className={count === 5 ? v3 ? 'four' : 'five' : 'three'}>{outputFrames(project, sources).slice(0, count).map(target =>
    <figure key={target.frame.id}>
      {(target.source || (v3 && sources.size > 0)) ? <FramePicture target={target} /> : <div className="frame-placeholder" />}
      {label && <figcaption>{two(target.index + 1)} · {v3 ? target.frame.title || 'Кадр серии' : demoLabels[target.index]}</figcaption>}
    </figure>
  )}</div>
}

createRoot(document.getElementById('root')!).render(<App />)
