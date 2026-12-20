import { track } from './analytics'
import { paths, route, templatePath, titles } from './routes'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import logo from '../assets/brand/skrinpak-logo.svg'
import { demoProject, demoProjects, loadDemo } from './templates/demo'
import { ExportDialog, saveFile } from './export/export'
import { canEditProject, type TemplateId } from './model'
import { outputFrames } from './templates/output-frames'
import { useWorkspaceNavigation, type View, type ExportCorrection } from './workspace-navigation'
import { addTarget, type ImportTarget } from './editor/import-batch'
import * as session from './editor/editor-session'
import * as cloud from './cabinet/session'
import { api, ApiError, cabinetEnabled, cabinetOrigin, type Credentials } from './cabinet/api'
import { PlanContext } from './cabinet/plan'
import { canUseTemplate, hasPro, projectLimit } from './cabinet/contracts'
import { useProjectCreation } from './cabinet/project-creation'
import { accountChannel, useCabinetIdentity, useCabinetOpening } from './cabinet/connection'
import { Admin } from './cabinet/admin'
import { AccountSettings, PlanLink } from './cabinet/account'
import { Billing } from './cabinet/billing'
import { Modal } from './cabinet/modal'
import { Login, Logout, NewProject, Projects, RenameProject, Transfer } from './cabinet/ui'
import { CabinetIcon, CabinetMenu, ProfileIcon } from './cabinet/visual'
import { readHead, readImport } from './storage'
import { two, seriesCatalogUrl, selectableTemplates, templateFor } from './templates/templates'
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
import { Requirements } from './screens/requirements'
import { Offer } from './screens/offer'
import { Agreement } from './screens/agreement'
import { Privacy } from './screens/privacy'
import { Contacts } from './screens/contacts'
import { Help } from './screens/help'
import { Pricing } from './screens/pricing'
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
  const [capabilityError, setCapabilityError] = useState('')
  const [capabilityAttempt, setCapabilityAttempt] = useState(0)
  const [checking, setChecking] = useState(true)
  const [auth, setAuth] = useState<Credentials | null>(null)
  const [atProjectLimit, setAtProjectLimit] = useState<boolean>()
  const authRef = useRef<Credentials | null>(null)
  const authWork = useRef(new AbortController())
  const [login, setLogin] = useState(false)
  const [checkout, setCheckout] = useState(false)
  function connectPro() {
    setCheckout(true)
    if (!auth && cabinetEnabled) setLogin(true)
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
  const fileInput = useRef<HTMLInputElement>(null)
  const fileContext = useRef<{ target: ImportTarget; retryId?: string; projectId?: string } | null>(null)
  const project = state.snapshot?.project
  useEffect(() => { if (initialPage !== 'admin') track('visit') }, [])
  useEffect(() => {
    if (!prototype && (view === 'home' || view === 'catalog' || view === 'pricing')) track(view)
  }, [view, prototype])
  useEffect(() => {
    if (project && !prototype) track('open', project)
  }, [project?.id, prototype])
  useEffect(() => {
    if (project && !prototype && (view === 'editor' || view === 'preview')) track(view, project)
  }, [view, project?.id, prototype])
  useEffect(() => {
    if (project && !prototype && view === 'upload') track('template', project)
  }, [view, project?.id, project?.template.id, prototype])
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
  const checkFooterLimit = !cabinetPage && !setupPage && !editorStep
  useEffect(() => {
    if (!auth || !checkFooterLimit) return
    const load = new AbortController()
    void api<{ projects: { locked?: boolean }[] }>('/projects', { signal: load.signal }, auth)
      .then(({ projects }) => {
        if (!load.signal.aborted) setAtProjectLimit(projects.filter(card => !card.locked).length >= projectLimit(auth.account))
      }).catch(() => { /* Keep the last known limit if the list is unavailable. */ })
    return () => load.abort()
  }, [auth, checkFooterLimit])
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
    authRef.current = value
    setAuth(value)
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

  const publicPage = view === 'pricing' || view === 'help' || view === 'contacts' || view === 'privacy' || view === 'agreement' || view === 'offer' || view === 'requirements'
  function navigate(next: View, correction?: ExportCorrection) {
    if (next === 'editor' || next === 'upload' || next === 'home') restoreCreateFocus.current = false
    navigation.show(next, correction)
  }
  const workspace = editorStep || view === 'upload' || view === 'preview'
  useLayoutEffect(() => {
    const path = view === 'template' ? templatePath(templateId) : paths[view]
    const title = view === 'template' ? templateFor(templateId).name : titles[view]
    document.title = title ? title + ' — СкринПак' : 'СкринПак — скриншоты для RuStore'
    const url = path + (prototype ? '#prototype' : '')
    const entry = workspace && hosted ? { cloudId: project?.id } :
      view === 'upload' && project ? { template: project.template.id } : null
    if (location.pathname !== path || (prototype && location.hash !== '#prototype')) {
      history.pushState(entry, '', url)
    } else if (project && workspace) {
      history.replaceState(entry, '')
    }
  }, [view, templateId, prototype, hosted, project?.id])

  useEffect(() => {
    const pop = async () => {
      const target = route(location.pathname)
      if (!target) return
      const demo = location.hash === '#prototype' && ['editor', 'preview', 'series-texts'].includes(target.view)
      const leaving = ['home', 'projects', 'account', 'admin', 'new-project'].includes(target.view) || demo
      if (prototype && !demo) {
        session.closeDemo()
        setDemoError('')
      } else if (!prototype && project && leaving) {
        if (!await session.leave()) {
          history.pushState(hosted ? { cloudId: project.id } : null, '', view === 'template' ? templatePath(templateId) : paths[view])
          return
        }
        session.activate('guest')
      } else if (project && !prototype) void session.save()
      setPrototype(demo)
      if (target.id) setTemplateId(target.id)
      navigate(target.view)
    }
    window.addEventListener('popstate', pop)
    return () => window.removeEventListener('popstate', pop)
  })

  const cloudId = workspace && !prototype && !project ? history.state?.cloudId : undefined
  useEffect(() => {
    if (!cloudId || !identityReady) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, authWork.current.signal])
    async function reopenCloud() {
      if (auth) {
        try {
          await cloud.open(cloudId, auth, signal)
          if (signal.aborted) return
          session.activate('cloud')
          setSelected('')
          if (view !== 'upload' && !canEditProject(cloud.getState().snapshot?.project)) {
            history.replaceState({ cloudId }, '', paths.upload)
            navigate('upload')
          }
          return
        } catch (error) {
          if (signal.aborted) return
          onAuthError(error)
        }
      }
      history.replaceState(null, '', paths.projects)
      navigate('projects')
    }
    void reopenCloud()
    return () => controller.abort()
  }, [cloudId, identityReady, auth, view])

  useEffect(() => {
    if (view === 'template' && !selectableTemplates.some(item => item.id === templateId)) {
      history.replaceState(null, '', paths.catalog)
      navigate('catalog')
      return
    }
    if (!workspace || prototype || project) return
    let active = true
    async function reopen() {
      const entry = history.state
      if (entry?.cloudId) return
      const restored = await session.restore()
      if (!active) return
      if (!restored && view === 'upload' && selectableTemplates.some(item => item.id === entry?.template)) {
        if (await session.start(entry.template) || !active) return
      }
      if (restored && (view === 'upload' || canEditProject(session.getState().snapshot?.project))) return
      const next = restored ? 'upload' : 'catalog'
      history.replaceState(null, '', paths[next])
      navigate(next)
    }
    void reopen()
    return () => { active = false }
  }, [view, prototype, templateId])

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
    if (!canUseTemplate(id, auth?.account)) return navigate('pricing')
    if (authRef.current) { setSetupTemplate(id); navigate('new-project'); return }
    if (await session.start(id)) { setSelected(''); navigate('upload') }
  }
  const showTemplate = (id: TemplateId) => {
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
    if (checkout && view === 'pricing') return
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
        <button disabled={checking || Boolean(capabilityError)} onClick={() => {
          const id = project?.template.id ?? 'clean'
          exitDemo()
          if (authRef.current) void start(id)
          else if (hasGuestDraft) {
            navigate('home')
            void restore()
          } else navigate('catalog')
        }}>{hasGuestDraft && !auth ? 'Продолжить черновик' : 'Создать свой проект'}</button>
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
        <button disabled={state.busy} onClick={() => void cloud.fork().then(success => {
          if (success) navigate(canEditProject(cloud.getState().snapshot?.project) ? 'editor' : 'upload')
        })}>Сохранить мои правки как новый проект</button>
      </> : !cloudEditor && <button onClick={() => void session.save(true)}>Повторить сохранение</button> :
        <button onClick={restore}>{state.status === 'error' ? 'Перечитать черновик' : 'Повторить открытие'}</button>}
    </div>}
    {view === 'admin' && auth?.account.isAdmin && <Admin auth={auth} />}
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
    {setupPage && auth && <NewProject initialTemplate={setupTemplate} initialName={creation.pending(auth.account.id)?.name} submit={createProject}
      preview={cover}>
      {demoErrorPanel}
    </NewProject>}

    {view === 'requirements' && <Requirements />}
    {view === 'offer' && <Offer />}
    {view === 'agreement' && <Agreement />}
    {view === 'privacy' && <Privacy />}
    {view === 'contacts' && <Contacts />}
    {view === 'help' && <Help openTemplates={() => auth ? void start('clean') : navigate('catalog')} />}
    {view === 'pricing' && <Pricing connectPro={connectPro} />}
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
      disabled={checking || Boolean(capabilityError) || state.busy || state.importing || creating || Boolean(auth && atProjectLimit !== false)} />}
    {exporting && project && <ExportDialog demo={prototype} project={project} sources={sources} onClose={navigation.closeExport}
      projectName={hosted ? cabinet.projectName : project.series.appName}
      unsaved={hosted && cloud.dirty()} onDownload={hosted ? cloud.downloaded : undefined}
      onFormat={format => {
        void session.command({ type: 'format', value: format })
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
    {checkout && !login && <Modal title="Подключить PRO" close={() => setCheckout(false)}>
      {auth ? <Billing auth={auth} checkout /> : <p>Для оплаты нужен доступ к личному кабинету.</p>}
    </Modal>}
    {auth && renaming && cloudEditor && <RenameProject initialName={projectLabel} close={() => setRenaming(false)}
      submit={cloud.rename} />}
    {logout && auth && <Logout dirty={cloud.dirty()} run={signOut} close={() => setLogout(false)} />}
    {transfer && auth && (view === 'projects' || view === 'admin') && <Transfer auth={auth} close={() => setTransfer(false)} open={openProject} onAuthError={onAuthError} />}
  </div></PlanContext.Provider>
}

createRoot(document.getElementById('root')!).render(<App />)
