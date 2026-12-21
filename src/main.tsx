import { useActivity, useCapabilities, useBrowserHistory, useRestoreProject } from './workspace-effects'
import { track } from './analytics'
import { paths, route, titles } from './routes'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import logo from '../assets/brand/skrinpak-logo.svg'
import { demoProject, demoProjects, loadDemo } from './templates/demo'
import { ExportDialog, saveFile } from './export/export'
import { canEditProject, type TemplateId } from './model'
import { outputFrames } from './templates/output-frames'
import { useWorkspaceNavigation, type View, type ExportCorrection } from './workspace-navigation'
import { useFilePicker } from './editor/use-file-picker'
import * as session from './editor/editor-session'
import * as cloud from './cabinet/session'
import { api, ApiError, cabinetEnabled, cabinetOrigin, type Credentials } from './cabinet/api'
import { PlanContext } from './cabinet/plan'
import { canUseTemplate, hasPro, reachedProjectLimit, type ProjectAvailability } from './cabinet/contracts'
import { useProjectCreation } from './cabinet/project-creation'
import { accountChannel, useCabinetIdentity, useCabinetOpening } from './cabinet/connection'
import { Admin } from './cabinet/admin'
import { AccountSettings, PlanLink } from './cabinet/account'
import { selectedTemplate, rememberTemplate, forgetTemplate } from './cabinet/pro-intent'
import { templateFor } from './templates/templates'
import { TemplateLock } from './templates/template-collection'
import { templatePath } from './routes'
import { Billing } from './cabinet/billing'
import { Modal } from './cabinet/modal'
import { Login, Logout, NewProject, Projects, RenameProject, Transfer } from './cabinet/ui'
import { CabinetIcon, CabinetMenu, ProfileIcon } from './cabinet/visual'
import { readHead, readImport } from './storage'
import { two, seriesCatalogUrl } from './templates/templates'
import { newProject } from './model'
import { work } from './rendering/worker-client'
import { Editor } from './screens/editor'
import { RejectedFiles } from './editor/frame-controls'
import { Preview } from './screens/preview'
import { SeriesTexts, useNarrowSeriesTexts } from './screens/series-texts'
import { Upload } from './screens/upload'
import { Home } from './screens/home'
import { TemplateDetail } from './screens/template-detail'
import { TemplateCatalog } from './screens/template-catalog'
import './style.css'
// Public page styles override the shared .shell rules.
import { PublicPages } from './screens/public-pages'
import { SiteFooter } from './screens/site-footer'
import './cabinet/style.css'
import './screens/editor-audit.css'

const statusNames = {
  idle: '', changed: 'Есть несохранённые изменения', saving: 'Сохранение…',
  saved: 'Черновик сохранён', error: 'Черновик не сохранён',
}
const initialRoute = route(location.pathname)
const initialPrototype = location.hash === '#prototype' && ['/', '/editor', '/preview', '/editor/texts'].includes(location.pathname)
const initialPage = initialRoute?.view === 'home' ? undefined : initialRoute?.view
function App() {
  const state = useSyncExternalStore(session.subscribe, session.getState)
  const hasGuestDraft = useSyncExternalStore(session.subscribe, session.hasGuestDraft)
  const cabinet = useSyncExternalStore(cloud.subscribe, cloud.getState)
  const navigation = useWorkspaceNavigation(initialPage ?? (initialPrototype ? 'editor' : 'home'))
  const { view, selected, setSelected, exporting, correction: exportCorrection, returnToExport } = navigation
  const [prototype, setPrototype] = useState(initialPrototype)
  const [templateId, setTemplateId] = useState<TemplateId>(initialRoute?.id ?? 'clean')
  const [demoError, setDemoError] = useState('')
  const [demoAttempt, setDemoAttempt] = useState(0)
  const { checking, capabilityError, setCapabilityAttempt } = useCapabilities()
  const [auth, setAuth] = useState<Credentials | null>(null)
  const [atProjectLimit, setAtProjectLimit] = useState<boolean>()
  const authRef = useRef<Credentials | null>(null)
  const authWork = useRef(new AbortController())
  const [login, setLogin] = useState(false)
  const fromCatalog = useRef(false)
  const continuedTemplate = useRef<TemplateId | undefined>(undefined)
  const [choice, setChoice] = useState(() => selectedTemplate())
  function clearChoice() {
    forgetTemplate()
    setChoice(undefined)
  }
  useEffect(() => {
    if (!choice) return
    const timer = window.setTimeout(clearChoice, Math.max(0, choice.expires - Date.now()))
    return () => clearTimeout(timer)
  }, [choice])
  const [checkout, setCheckout] = useState(false)
  function connectPro() {
    setCheckout(true)
    if (identityReady && !auth && cabinetEnabled) setLogin(true)
  }
  const [loginAttempt, setLoginAttempt] = useState(0)
  const [logout, setLogout] = useState(false)
  const [accountDeleted, setAccountDeleted] = useState(false)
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
  const creation = useProjectCreation()
  const { creating } = creation
  const emailHint = useRef('')
  const project = state.snapshot?.project
  const { choose, input } = useFilePicker(project?.id, state.importing)
  useActivity(initialPage, view, prototype, project)
  const sources = state.sources
  const currentFrame = project?.frames.find(frame => frame.id === selected) ?? project?.frames[0]
  const textsPage = view === 'series-texts'
  const narrowTexts = useNarrowSeriesTexts()
  const editorStep = view === 'editor' || textsPage
  const choosingTemplate = view === 'catalog' || view === 'template'
  const projectPage = view === 'upload' || editorStep || view === 'preview' || (choosingTemplate && Boolean(project))
  const hosted = session.isCloud()
  const projectLabel = hosted ? cabinet.projectName :
    project?.series.appName ? `Проект «${project.series.appName}»` : 'Проект без названия'
  const saveLabel = hosted ? { ...statusNames, saved: 'Все изменения сохранены', error: 'Не удалось сохранить' }[state.status] : statusNames[state.status]
  const cabinetPage = view === 'projects' && Boolean(auth)
  const setupPage = view === 'new-project' && Boolean(auth)
  const checkProjectLimit = !cabinetPage && (!editorStep || prototype || Boolean(cabinet.conflict))
  const [limitFailed, setLimitFailed] = useState(false)
  const checkingProLimit = hasPro(auth?.account) && atProjectLimit === undefined
  const hideProCreation = hasPro(auth?.account) && atProjectLimit !== false
  const limitStatus = limitFailed ? 'Не удалось проверить лимит. Откройте «Мои проекты».' : 'Проверяем лимит проектов…'
  useEffect(() => {
    if (!auth || !checkProjectLimit) return
    const load = new AbortController()
    setLimitFailed(false)
    void api<ProjectAvailability>('/projects', { signal: load.signal }, auth)
      .then(list => {
        if (!load.signal.aborted) setAtProjectLimit(reachedProjectLimit(list, auth.account))
      }).catch(() => { if (!load.signal.aborted) setLimitFailed(true) })
    return () => load.abort()
  }, [auth, checkProjectLimit])
  const cloudStep = hosted && projectPage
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
    creation.accountChanged(value?.account.id)
    if (authRef.current?.account.id !== value?.account.id) continuedTemplate.current = undefined
    authRef.current = value
    setAuth(value)
    setChoice(selectedTemplate(value?.account.id))
    setAtProjectLimit(undefined)
    cloud.updateExportAccount(value)
    if (value) { emailHint.current = value.account.email; setAccountDeleted(false) }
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

  const identityReady = useCabinetIdentity(() => authRef.current, async (current, initial) => {
    setCredentials(current)
    const signal = authWork.current.signal
    if (initial && (location.pathname === '/' || location.pathname === '/projects') && location.hash !== '#prototype') {
      history.replaceState(null, '', paths.projects)
      navigation.show('projects')
    }
    if (signal.aborted) return
    if (cloud.owner()) void cloud.resume(current)
    if (initial && (location.pathname === '/' || location.pathname === '/projects') && location.hash !== '#prototype' && !session.isCloud() && await readImport(current.account.id) && !signal.aborted) setTransfer(true)
  }, onAuthError)

  useEffect(() => {
    if (checkout && identityReady && cabinetEnabled && !auth) setLogin(true)
  }, [checkout, identityReady, auth])

  useEffect(() => {
    if (cabinet.locked) {
      setCredentials(null)
      setLogin(true)
    }
  }, [cabinet.locked])

  useEffect(() => { void session.refreshAvailability() }, [])
  useEffect(() => {
    setCanTransfer(false)
    if (!auth || (view !== 'projects' && view !== 'admin')) return
    let active = true
    void Promise.all([readHead(), readImport(auth.account.id)]).then(found => {
      if (active) setCanTransfer(found.some(Boolean))
    }).catch(() => {})
    return () => { active = false }
  }, [auth, view, transfer])
  useEffect(() => {
    if (!cabinetEnabled) return
    const updated = () => setRevision(value => value + 1)
    window.addEventListener('skrinpak:export-mark', updated)
    return () => window.removeEventListener('skrinpak:export-mark', updated)
  }, [])
  useEffect(() => {
    if (!prototype) return
    let active = true
    void loadDemo().then(data => { if (active) { session.openDemo(demoProject, data); track('demo'); setDemoError('') } })
      .catch(error => { if (active) setDemoError(session.messageFor(error)) })
    return () => { active = false }
  }, [prototype, demoAttempt])

  const publicPage = view === 'pricing' || view === 'help' || view === 'contacts' || view === 'privacy' || view === 'agreement' || view === 'offer' || view === 'requirements'
  function navigate(next: View, correction?: ExportCorrection) {
    if (next === 'editor' || next === 'upload' || next === 'home') restoreCreateFocus.current = false
    navigation.show(next, correction)
  }
  const workspace = editorStep || view === 'upload' || view === 'preview'
  const locationState = { view, prototype, templateId, hosted, project, workspace, navigate }
  useBrowserHistory(locationState, setPrototype, setDemoError, setTemplateId)
  const cloudId = useRestoreProject(locationState, auth, authWork, identityReady, onAuthError, setSelected)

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
      await creation.create(name, newProject(id).template, current, signal, head => {
        setAtProjectLimit(undefined)
        if (continuedTemplate.current === id && hasPro(current.account)) track('pro_project')
        continuedTemplate.current = undefined
        cloud.install(head, new Map(), current)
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
    if (!canUseTemplate(id, auth?.account)) {
      rememberTemplate(id, auth?.account.id)
      setChoice(selectedTemplate(auth?.account.id))
      return navigate('pricing')
    }
    if (authRef.current && atProjectLimit) return navigate('projects')
    if (authRef.current) { setSetupTemplate(id); navigate('new-project'); return }
    if (await session.start(id)) { setSelected(''); navigate('upload') }
  }
  const showTemplate = (id: TemplateId) => {
    fromCatalog.current = view === 'catalog'
    setTemplateId(id)
    navigate('template')
  }
  const useSelectedTemplate = async () => {
    if (!project) return start(templateId)
    if (templateId !== project.template.id) {
      const changed = await session.command({ type: 'template', id: templateId, base: project })
      if (!changed) return
    }
    navigate('upload')
  }
  const restore = async () => {
    if (await session.restore()) {
      setSelected('')
      navigate(canEditProject(session.getState().snapshot?.project) ? 'editor' : 'upload')
    }
  }
  function exitDemo() {
    session.closeDemo()
    setPrototype(false)
    setDemoError('')
    setSelected('')
  }
  const home = async () => {
    if (prototype) exitDemo()
    else if (projectPage && !(await session.leave())) return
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
    if (prototype) exitDemo()
    if ((checkout || selectedTemplate(current.account.id)) && view === 'pricing') return
    navigate(view === 'account' || view === 'new-project' ? view : 'projects')
    const signal = authWork.current.signal
    if (session.isCloud() || signal.aborted) return
    try {
      const found = (await readImport(current.account.id)) || (await readHead())
      if (!signal.aborted && found) setTransfer(true)
    } catch { /* The transfer action remains available. */ }
  }

  const signOut = async (withSave: boolean, everywhere = false) => {
    const current = authRef.current
    if (!current) return
    if (withSave) {
      await cloud.save(true)
      if (cloud.dirty()) throw new ApiError(503, 'SaveFailed')
    }
    await api(everywhere ? '/auth/logout-all' : '/auth/logout', { method: 'POST' }, current)
    finishSignOut()
  }
  function finishSignOut() {
    clearChoice()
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
  const move = (id: string, to: number) => void session.command({ type: 'move', id, to })
  const cover = (id: TemplateId) =>
    <img className="v3-catalog-cover" src={seriesCatalogUrl(id)} alt="" />
  const demoErrorPanel = demoError && <p className="alert">{demoError} <button onClick={() => setDemoAttempt(x => x + 1)}>Повторить</button></p>
  const loginDialog = login && <Login key={loginAttempt} emailHint={cabinet.locked ? emailHint.current : ''}
    close={() => { setLogin(false); setCheckout(false) }} onSuccess={value => void signedIn(value)} />

  if (view === 'admin' && !auth?.account.isAdmin) return <main className="shell public-page">
    {identityReady ? <><h1>Страница недоступна</h1><a href="/">На главную</a></> : <p role="status">Загружаем кабинет…</p>}
  </main>

  if (cloudId) return <main className="shell public-page"><p role="status">Открываем проект…</p></main>

  if (hosted && cabinet.locked) return <main className="shell public-page cabinet">
    <h1>Войдите снова</h1>
    <p className="lede">Сеанс завершился. Чтобы продолжить работу, войдите в исходный аккаунт.</p>
    <div className="actions">
      <button className="primary" onClick={() => setLogin(true)}>Войти</button>
      <button onClick={() => void home()}>Вернуться на главную</button>
    </div>{loginDialog}
  </main>

  const cabinetHeader = cabinetPage || view === 'admin' || view === 'account' || (publicPage && Boolean(auth))
  const cabinetLayout = cabinetHeader || setupPage || cloudStep
  const guestTemplates = choosingTemplate || (!auth && (view === 'home' || publicPage))
  const saveStatus = <div className={`cabinet-save ${state.status}`}>
    <small className={`save-status ${state.status}`} role={state.status === 'error' && hosted ? 'alert' : 'status'}
      title={cloudEditor && state.storageError ? state.storageError : undefined}>
      {cloudEditor && state.status === 'saving' && <span className="cabinet-saving-spinner" aria-hidden="true" />}
      {cloudEditor && state.status === 'error' && <CabinetIcon name="warning" />}{saveLabel}
    </small>
    {cloudEditor && state.storageError && !cabinet.conflict &&
      <button onClick={() => void session.save(true)}>Повторить</button>}
  </div>
  if (projectPage && project && ((hosted && cabinet.projectLocked) || (!choosingTemplate && !canUseTemplate(project.template.id, auth?.account)))) {
    return <main className="shell public-page"><h1>Для доступа нужен PRO</h1>
      <a href="/pricing">Тарифы</a> · <a href={auth ? '/projects' : '/'}>Вернуться</a></main>
  }
  return <PlanContext.Provider value={auth?.account}><div className={setupPage ? 'cabinet-layout cabinet-setup-layout' : cabinetLayout ? 'cabinet-layout' : guestTemplates ? 'guest-template-layout' : undefined}>
    <header className={`topbar ${projectPage && !prototype ? 'project-header ' : ''}${cabinetHeader ? 'cabinet-list-header' : cloudEditor ? 'cabinet-editor-header' : setupPage ? 'cabinet-new-header' : ''}${textsPage ? ' series-text-topbar' : ''}${editorStep ? ' work-topbar' : view === 'preview' ? ' preview-topbar' : ''}`}>
      <div className="brand-group"><button className="brand plain" aria-label="СкринПак, главная" onClick={home} disabled={creating}><img src={logo} alt="СкринПак" /></button>
        {(cloudStep || setupPage) && <button className="plain cabinet-back" onClick={home} disabled={creating}><CabinetIcon name="arrow-left" />Мои проекты</button>}
        {(view === 'upload' || choosingTemplate) && <button className="plain wizard-back" disabled={state.importing || state.busy}
          onClick={view === 'catalog' ? home : () => navigate('catalog')}>
          <CabinetIcon name="arrow-left" />Назад
        </button>}
      </div>
      {prototype ? <div className="demo-banner">
        <span>{!project && !demoError ? 'Загружаем пример «Пункт»…' : 'Пример «Пункт» · Изменения не сохраняются'}</span>
        {hideProCreation ?
          <button onClick={() => { exitDemo(); navigate('projects') }}>Мои проекты</button> :
        <button disabled={checking || Boolean(capabilityError)} onClick={() => {
          const id = project?.template.id ?? 'clean'
          exitDemo()
          if (authRef.current) void start(id)
          else if (hasGuestDraft) {
            navigate('home')
            void restore()
          } else navigate('catalog')
        }}>{hasGuestDraft && !auth ? 'Продолжить черновик' : 'Создать свой проект'}</button>}
      </div> : !projectPage && !setupPage && auth && <nav className="nav" aria-label="Навигация">
        <button className={view === 'projects' ? 'active' : ''} aria-current={cabinetPage ? 'page' : undefined}
          onClick={() => navigate('projects')}>Мои проекты</button>
      </nav>}
      <div className="header-end">
        {projectPage ? editorStep ? <>
          {!prototype && !narrowTexts && saveStatus}
          {exportCorrection && <button className="primary desktop-export-return" onClick={returnToExport}>Назад к экспорту</button>}
          <button className="dark" disabled={!canEditProject(project)} onClick={() => { void session.save(); navigate('preview') }}>
            Предпросмотр{cloudEditor && <CabinetIcon name="arrow-right" />}</button>
        </> : <strong>{projectLabel}</strong> : <>
          {cabinetEnabled && !auth && <button className="primary" onClick={() => setLogin(true)}>Войти</button>}
          {auth && <CabinetMenu className="account-menu" label="Профиль" summary={<>
            <span className="profile-mark"><ProfileIcon name="cards" /></span>
            <span className="profile-label">{profile}</span><ProfileIcon name="down" />
          </>}>
            <div className="profile-info">
              <strong>{auth.account.email}</strong>
              <span>{hasPro(auth.account) ? "PRO" : "Бесплатный тариф"}</span>
              {!hasPro(auth.account) && <PlanLink compact />}
            </div>
            <button disabled={creating} onClick={() => navigate('account')}><ProfileIcon name="settings" />Настройки аккаунта</button>
            {auth.account.isAdmin && <button disabled={creating} onClick={() => location.assign('/admin')}><ProfileIcon name="admin" />Админка</button>}
            {canTransfer && <button onClick={() => setTransfer(true)}><ProfileIcon name="transfer" />Перенести локальный черновик</button>}
            <hr />
            <button className="profile-logout" onClick={() => setLogout(true)} disabled={creating}><ProfileIcon name="logout" />Выйти</button>
          </CabinetMenu>}
        </>}
      </div>
      {textsPage && narrowTexts && activeTextTarget && <button className="series-text-back mobile-text-return" type="button"
        aria-label={`К редактированию кадра ${two(activeTextTarget.index + 1)}`} onClick={backFromTexts}>
        <CabinetIcon name="arrow-left" />К кадру {two(activeTextTarget.index + 1)}
      </button>}
    </header>

    {prototype && demoErrorPanel}
    {editorStep && exportCorrection && <div className="mobile-export-return">
      <button className="primary" onClick={returnToExport}>Назад к экспорту</button>
    </div>}

    {capabilityError && <div className="alert shell" role="alert">{capabilityError} <button onClick={() => setCapabilityAttempt(x => x + 1)}>Повторить проверку</button></div>}
    {state.notice && <div className="notice shell">
      <span role="status">{state.notice}</span>
      {state.notice.includes('другой вкладке') && <>
        <button onClick={() => void session.takeEditing().then(success => {
          if (success && projectPage) navigate(canEditProject(session.getState().snapshot?.project) ? 'editor' : 'upload')
        })}>Взять редактирование</button>
        {state.available && !projectPage && <button onClick={restore}>Открыть сохранённую серию</button>}
      </>}
    </div>}
    {state.storageError && <div className={`alert shell ${cloudEditor && !cabinet.conflict ? 'cabinet-save-details' : ''}`}>
      <span role="alert">{state.storageError}</span>
      {state.status === 'error' && !hosted && <><button onClick={() => void session.save(true)}>Повторить сохранение</button>
        <button onClick={() => void session.clearHistory()}>Очистить историю</button></>}
      {hosted ? cabinet.conflict ? <>
        <button onClick={() => void restore()}>Открыть сохранённую версию</button>
        {hideProCreation ? <span>{atProjectLimit ? 'Для сохранения копии освободите место в «Моих проектах».' : limitStatus}</span> :
        <button disabled={state.busy} onClick={() => void cloud.fork().then(success => {
          if (success) navigate(canEditProject(cloud.getState().snapshot?.project) ? 'editor' : 'upload')
        })}>Сохранить мои правки как новый проект</button>}
      </> : !cloudEditor && <button onClick={() => void session.save(true)}>Повторить сохранение</button> :
        <button onClick={restore}>{state.status === 'error' ? 'Перечитать черновик' : 'Повторить открытие'}</button>}
    </div>}
    {view === 'admin' && auth?.account.isAdmin && <Admin auth={auth} />}
    {choice && (view === 'pricing' || (auth && view === 'account')) && <section className={`shell pro-choice pro-choice-${view}`}>
      {hasPro(auth?.account) ? <>
        <h2>PRO подключён</h2>
        {choice.editing ? <p>Вернитесь во вкладку редактора и нажмите «Использовать шаблон», чтобы применить «{templateFor(choice.id).name}».</p>
          : checkingProLimit ? <p role="status">{limitStatus}</p>
          : atProjectLimit ? <p>Достигнут лимит проектов. Чтобы создать новый проект, удалите один из существующих.</p>
          : <><p>Теперь вы можете создать проект с шаблоном «{templateFor(choice.id).name}».</p>
            <button className="primary" onClick={() => {
              clearChoice()
              continuedTemplate.current = choice.id
              void start(choice.id)
            }}>Создать проект</button></>}
        <button onClick={() => { clearChoice(); navigate('projects') }}>Мои проекты</button>
      </> : <>
        <p className="pro-choice-template">
          <span className="pro-choice-icon"><TemplateLock /></span>
          <span>Шаблон <strong>«{templateFor(choice.id).name}»</strong> доступен с <b>PRO</b></span>
        </p>
        <a href={templatePath(choice.id)} onClick={clearChoice}><CabinetIcon name="arrow-left" />Вернуться к шаблону</a>
        {view === 'account' && <a href="/pricing">Перейти к тарифам</a>}
      </>}
      <button className="plain icon-btn pro-choice-close" aria-label="Закрыть" onClick={clearChoice}><CabinetIcon name="close" /></button>
    </section>}
    {auth && view === 'account' && <AccountSettings auth={auth} back={() => navigate('projects')}
      logout={() => signOut(false, true)} onAuthError={onAuthError} deleted={() => {
        emailHint.current = ''
        finishSignOut()
        setAccountDeleted(true)
      }} />}
    {accountDeleted && !auth && view === 'home' && <div className="notice shell">
      <span role="status">Аккаунт и все его проекты удалены.</span>
      <button className="plain" onClick={() => setAccountDeleted(false)}>Закрыть</button>
    </div>}
    {auth && (cabinetPage || (setupPage && restoreCreateFocus.current)) && <Projects auth={auth} seed={revision} open={openProject}
      hidden={setupPage} onLimitChange={setAtProjectLimit}
      create={() => { restoreCreateFocus.current = true; void start('clean') }} createRef={focusCreateCard}
      createDisabled={checking || Boolean(capabilityError) || state.busy || creating}
      order={projectOrder} changeOrder={() => setProjectOrder(order => order === 'desc' ? 'asc' : 'desc')} onAuthError={onAuthError} />}
    {(view === 'projects' || view === 'account' || view === 'new-project') && !auth && <main className="shell public-page"><h1>{titles[view]}</h1>
      <button className="primary" onClick={() => setLogin(true)}>Войти</button></main>}
    {setupPage && auth && atProjectLimit && <main className="shell public-page"><p>Достигнут лимит облачных проектов. Удалите один из доступных проектов.</p><button onClick={() => navigate('projects')}>Мои проекты</button></main>}
    {setupPage && checkingProLimit && <main className="shell public-page" role="status">{limitStatus} {limitFailed && <button onClick={() => navigate('projects')}>Мои проекты</button>}</main>}
    {setupPage && auth && !checkingProLimit && !atProjectLimit && <NewProject initialTemplate={setupTemplate} initialName={creation.pending(auth.account.id)?.name} submit={createProject}
      preview={cover}>
      {demoErrorPanel}
    </NewProject>}
    <PublicPages view={view} identityReady={identityReady} openTemplates={() => auth ? void start('clean') : navigate('catalog')} connectPro={connectPro} />
    {view === 'home' && <Home
      disabled={checking || Boolean(capabilityError) || state.busy} canRestore={state.available && !auth}
      removeDraft={() => void session.removeDraft()} start={() => navigate('catalog')} tryDemo={() => {
        setSelected('')
        setPrototype(true)
        navigate('editor')
      }} restore={() => void restore()} />}

    {view === 'catalog' && <TemplateCatalog examples={demoProjects}
      cover={cover} error={demoErrorPanel} select={showTemplate} />}

    {view === 'template' && <TemplateDetail locked={!canUseTemplate(templateId, auth?.account)} id={templateId}
      editing={Boolean(project)} upgrade={() => {
        track(fromCatalog.current ? 'pricing_catalog' : 'pricing_template')
        rememberTemplate(templateId, auth?.account.id, Boolean(project))
        if (project) window.setTimeout(forgetTemplate, 0)
      }}
      demoProject={demoProjects[templateId]}
      disabled={checking || Boolean(capabilityError) || state.busy || creating}
      start={() => void useSelectedTemplate()} />}

    {view === 'upload' && project && <Upload hosted={hosted} project={project} sources={sources} rejected={state.rejected}
      importing={state.importing} choose={choose} move={move}
      onContinue={() => { setSelected(project.frames[0].id); navigate('editor') }}>
      {state.available && state.status === 'idle' && <button onClick={restore}>Вернуться к сохранённому черновику</button>}
      {saveLabel && (!hosted || state.status !== 'saved') && <small className={`save-status ${state.status}`} role="status">{saveLabel}</small>}
    </Upload>}

    {view === 'editor' && project && <Editor project={project} sources={sources} frame={currentFrame} selected={selected} projectName={hosted ? projectLabel : undefined}
      mobile={narrowTexts} status={prototype ? undefined : saveStatus} requestSlot={exportCorrection && 'slot' in exportCorrection ? exportCorrection.slot : undefined}
      onTexts={() => { void session.save(); navigate('series-texts') }}
      onRename={cloudEditor && auth ? () => setRenaming(true) : undefined}
      onUpload={cloudEditor ? () => { void session.save(); navigate('upload') } : undefined}
      select={setSelected} prototype={prototype} importing={state.importing} choose={choose}
      undo={Boolean(state.snapshot?.past.length) || state.status === 'changed'} redo={Boolean(state.snapshot?.future.length)}>
      {state.rejected.length > 0 && <RejectedFiles entries={state.rejected} choose={choose} />}
      {prototype && project.template.id === 'clean' && <button onClick={() => {
          if (!currentFrame) return
          const target = outputFrames(project, sources).find(item => item.frame.id === currentFrame.id)
          if (!target?.source) return
          const index = target.index
          void work('encode', { target, format: 'png' })
            .then(result => { if (result.blob) saveFile(result.blob, `${two(index + 1)}.png`) })
        }}>Скачать PNG кадра</button>}
    </Editor>}

    {textsPage && activeTextTarget && <SeriesTexts targets={textTargets} active={activeTextTarget} select={setSelected} back={backFromTexts}
      requestedField={exportCorrection && 'text' in exportCorrection ? exportCorrection.text : undefined}
      name={hosted ? projectLabel : project?.series.appName || 'Серия без названия'} status={prototype ? undefined : saveStatus} narrow={narrowTexts}
      disabled={state.importing || state.busy} undo={Boolean(state.snapshot?.past.length) || state.status === 'changed'}
      redo={Boolean(state.snapshot?.future.length)} />}

    {view === 'preview' && project && <Preview project={project} sources={sources} prototype={prototype}
      exportButton={navigation.exportButton} firstAssignment={navigation.firstAssignment} onAssignment={slot => {
        setSelected(`output-${slot.tiles[0]}`)
        navigate('editor', { slot: slot.key })
      }}
      onEdit={() => navigate('editor')} onExport={navigation.openExport} />}
    {!editorStep && !setupPage && <SiteFooter openTemplates={() => { if (prototype) exitDemo(); navigate('catalog') }}
      disabled={checking || Boolean(capabilityError) || state.busy || state.importing || creating || Boolean(cabinetPage && atProjectLimit)} />}
    {exporting && project && <ExportDialog demo={prototype} project={project} sources={sources} onClose={navigation.closeExport}
      projectName={hosted ? cabinet.projectName : project.series.appName}
      unsaved={hosted && cloud.dirty()} onDownload={hosted ? cloud.downloaded : undefined}
      onFormat={format => {
        void session.command({ type: 'format', value: format })
      }} onFrame={id => { setSelected(id); navigate('editor') }}
      onText={(id, text) => { setSelected(id); navigate('series-texts', { text: { ...text, frameId: id } }) }} />}

    {input}
    {loginDialog}
    {checkout && !login && (auth || !cabinetEnabled) && <Modal title="Подключить PRO" close={() => setCheckout(false)}>
      {auth ? <Billing auth={auth} checkout /> : <p>Для оплаты нужен доступ к личному кабинету.</p>}
    </Modal>}
    {auth && renaming && cloudEditor && <RenameProject initialName={projectLabel} close={() => setRenaming(false)}
      submit={cloud.rename} />}
    {logout && auth && <Logout dirty={cloud.dirty()} run={signOut} close={() => setLogout(false)} />}
    {transfer && auth && (view === 'projects' || view === 'admin') && <Transfer atLimit={atProjectLimit} auth={auth} close={() => setTransfer(false)} open={openProject} onAuthError={onAuthError} />}
  </div></PlanContext.Provider>
}

createRoot(document.getElementById('root')!).render(<App />)
