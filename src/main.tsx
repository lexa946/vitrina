import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import logo from '../assets/brand/vitrina-logo.png'
import punktIcon from '../assets/brand/punkt-icon.png'
import { overrideGradient } from './color'
import { CropDialog } from './crop-dialog'
import { demoLabels, demoProject, demoProjects, loadDemo } from './demo'
import { ExportDialog, saveFile } from './export'
import { maxFrames, validCount, type Frame, type Project, type Source, type TemplateId } from './model'
import { emptySources, FramePicture, SourcePicture } from './pictures'
import * as session from './editor-session'
import * as cloud from './cabinet/session'
import { api, ApiError, cabinetEnabled, errorText, type CloudHead, type Credentials, type Identity } from './cabinet/api'
import { Login, Logout, Projects, Transfer } from './cabinet/ui'
import { readHead, readImport } from './storage'
import { demoScreens, gradientStops, templateFor, templates, two } from './templates'
import { work } from './worker-client'
import './style.css'

type View = 'home' | 'catalog' | 'template' | 'upload' | 'editor' | 'preview' | 'projects'
const descriptions: Record<TemplateId, string> = {
  clean: 'Крупный экран в центре и короткий заголовок над ним.',
  offset: 'Экран смещён к краю, а рядом — отдельный текстовый блок.',
  detail: 'Увеличенная деталь интерфейса выходит на передний план.',
}
const statusNames = {
  idle: '', changed: 'Есть несохранённые изменения', saving: 'Сохранение…',
  saved: 'Черновик сохранён', error: 'Черновик не сохранён',
}
const initialPrototype = location.hash === '#prototype'
const accountChannel = cabinetEnabled ? new BroadcastChannel('vitrina:account') : undefined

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
  const [cabinetError, setCabinetError] = useState('')
  const [revision, setRevision] = useState(0)
  const [creating, setCreating] = useState(false)
  const createAttempt = useRef<{ template: TemplateId; key: string } | undefined>(undefined)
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

  const setCredentials = (value: Credentials | null) => {
    authWork.current.abort()
    authWork.current = new AbortController()
    opening.current?.abort()
    authRef.current = value
    setAuth(value)
    cloud.updateExportAccount(value)
    if (value) emailHint.current = value.account.email
    else { setTransfer(false); setExporting(false) }
  }
  const onAuthError = useCallback((reason: unknown) => {
    if (!(reason instanceof ApiError) || (reason.status !== 401 && reason.code !== 'AccountChanged')) return
    cloud.pause()
    setCredentials(null)
    setLogin(true)
  }, [])

  useEffect(() => {
    if (!cabinetEnabled) return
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
          if (initial && !initialPrototype) setView('projects')
          if (cloud.owner()) void cloud.resume(current)
          if (initial && await readImport(current.account.id)) setTransfer(true)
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
    setCabinetError('')
    navigate(validCount(cloud.getState().snapshot?.project.frames.length ?? 0) ? 'editor' : 'upload')
  }
  const start = async (id: TemplateId) => {
    const current = authRef.current
    if (current && !creating) {
      const signal = authWork.current.signal
      setCreating(true)
      setCabinetError('')
      if (createAttempt.current?.template !== id) createAttempt.current = { template: id, key: crypto.randomUUID() }
      try {
        const head = await api<CloudHead>('/projects', { method: 'POST', key: createAttempt.current.key,
          body: { projectName: 'Проект без названия', template: { id, version: 1 } }, signal }, current)
        signal.throwIfAborted()
        createAttempt.current = undefined
        cloud.install(head, new Map(), current)
        session.activate('cloud')
        setSelected('')
        navigate('upload')
      } catch (error) {
        if (!signal.aborted) { setCabinetError(errorText(error)); onAuthError(error) }
      } finally { setCreating(false) }
      return
    }
    if (current) return
    if (await session.start(id)) { setSelected(''); navigate('upload') }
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
    navigate(hosted && authRef.current ? 'projects' : 'home')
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
    setCabinetError('')
    navigate('projects')
    const signal = authWork.current.signal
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

  return <>
    <header className="topbar">
      <div className="brand-group"><button className="brand plain" aria-label="Витрина, главная" onClick={home}><img src={logo} alt="Витрина" /></button>
        {hosted && step > 0 && <button className="plain" onClick={home}>Мои проекты</button>}</div>
      {step ? <nav className="steps" aria-label="Этапы проекта">
        {(['Загрузка', 'Редактор', 'Предпросмотр'] as const).map((label, index) =>
          <button key={label} aria-current={step === index + 1 ? 'step' : undefined}
            className={step === index + 1 ? 'active' : ''} disabled={!project || (index === 0 && Boolean(prototype)) ||
              (index > 0 && !validCount(project.frames.length))} onClick={() => {
              void session.save()
              navigate((['upload', 'editor', 'preview'] as const)[index])
            }}><span>{step > index + 1 ? '✓' : index + 1}</span>{label}</button>,
        )}
      </nav> : <nav className="nav" aria-label="Навигация">
        <button className={view === 'home' ? 'active' : ''} onClick={() => navigate('home')}>Главная</button>
        <button className={view === 'catalog' || view === 'template' ? 'active' : ''} onClick={() => navigate('catalog')}>Шаблоны</button>
        {auth && <button className={view === 'projects' ? 'active' : ''} onClick={() => navigate('projects')}>Мои проекты</button>}
      </nav>}
      <div className="header-end">
        {step ? view === 'editor' ? <>
          {prototype ? <small>Демо «Пункт»</small> : <small className={`save-status ${state.status}`} role="status">{saveLabel}</small>}
          <button className="dark" disabled={!project || !validCount(project.frames.length)} onClick={() => { void session.save(); navigate('preview') }}>Предпросмотр</button>
        </> : <strong>{projectLabel}</strong> : <>
          {cabinetEnabled && !auth && <button onClick={() => setLogin(true)}>Войти</button>}
          {auth && <details className="project-menu account-menu"><summary>{auth.account.email}</summary><div>
            <button onClick={() => setLogout(true)}>Выйти</button></div></details>}
          <button className={auth ? 'primary' : undefined} disabled={checking || Boolean(capabilityError) || state.busy || creating}
            onClick={() => start('clean')}>＋ Новый проект</button>
        </>}
        {hosted && step > 0 && <details className="project-menu account-menu"><summary aria-label="Профиль">···</summary><div>
          <button onClick={() => setLogout(true)}>Выйти</button></div></details>}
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
    {state.storageError && <div className="alert shell">
      <span role="alert">{state.storageError}</span>
      {state.status === 'error' && !hosted && <><button onClick={() => void session.save(true)}>Повторить сохранение</button>
        <button onClick={() => void session.clearHistory()}>Очистить историю</button></>}
      {hosted ? cabinet.conflict ? <>
        <button onClick={() => void restore()}>Открыть сохранённую версию</button>
        <button disabled={state.busy} onClick={() => void cloud.fork().then(success => {
          if (success) navigate(validCount(cloud.getState().snapshot?.project.frames.length ?? 0) ? 'editor' : 'upload')
        })}>Сохранить мои правки как новый проект</button>
      </> : <button onClick={() => void session.save(true)}>Повторить сохранение</button> :
        <button onClick={restore}>{state.status === 'error' ? 'Перечитать черновик' : 'Повторить открытие'}</button>}
    </div>}
    {cabinetError && <p className="alert shell" role="alert">{cabinetError} <button onClick={() => start(createAttempt.current?.template ?? 'clean')}>Повторить</button></p>}
    {view === 'projects' && auth && <Projects auth={auth} seed={revision} open={openProject} create={() => start('clean')}
      catalog={() => navigate('catalog')} transfer={() => setTransfer(true)} onAuthError={onAuthError} />}
    {view === 'projects' && !auth && <main className="shell public-page"><h1>Мои проекты</h1>
      <button onClick={() => setLogin(true)}>Войти</button></main>}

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
      <div className="catalog">
        {templates.map(item => {
          const id = item.id as TemplateId
          return <article className="template-card" key={id}>
            <div className={`template-art ${id}`}><DemoFrames project={demoProjects[id]} sources={demo} count={3} /></div>
            <div className="template-copy">
              <h2>{item.name}</h2><p>{descriptions[id]}</p>
              <div><small>5 КАДРОВ · 9∶16</small><button className={id === 'clean' ? 'primary' : ''} onClick={() => {
                setTemplateId(id)
                navigate('template')
              }}>Смотреть шаблон</button></div>
            </div>
          </article>
        })}
      </div>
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
        <div className="stage"><DemoFrames project={demoProjects[templateId]} sources={demo} label /></div>
        {demoErrorPanel}
      </section>
      <p className="caption">Вертикальная серия　 1080 × 1920 px　 PNG / JPG</p>
    </main>}

    {view === 'upload' && project && <Upload project={project} sources={sources} rejected={state.rejected}
      importing={state.importing} choose={choose} move={move}
      onContinue={() => { setSelected(project.frames[0].id); navigate('editor') }}>
      {state.available && state.status === 'idle' && <button onClick={restore}>Вернуться к сохранённому черновику</button>}
      {saveLabel && <small className={`save-status ${state.status}`} role="status">{saveLabel}</small>}
    </Upload>}

    {view === 'editor' && project && <Editor project={project} sources={sources} frame={currentFrame} projectName={hosted ? projectLabel : undefined}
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
    {view !== 'editor' && <footer className="shell footer"><strong>Витрина</strong><span>{step ? projectLabel : 'Скриншоты для RuStore'}</span></footer>}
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
    {logout && auth && <Logout dirty={cloud.dirty()} run={signOut} close={() => setLogout(false)} />}
    {transfer && auth && view === 'projects' && <Transfer auth={auth} close={() => setTransfer(false)} open={openProject} onAuthError={onAuthError} />}
  </>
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

type FrameControls = {
  choose: (frame?: string, rejected?: string) => void
  move: (id: string, index: number) => void
}

function RejectedFiles({ entries, choose }: { entries: session.Rejected[]; choose: FrameControls['choose'] }) {
  return <ul className="rejected">{entries.map(item => <li key={item.id}>
    <strong>{item.name}</strong><p role="alert">{item.reason}</p>
    <div className="actions"><button onClick={() => choose(item.frameId, item.id)}>Заменить {item.name}</button>
      <button onClick={() => session.discardRejected(item.id)}>Убрать</button></div>
  </li>)}</ul>
}

function OrderButtons({ frame, index, length, move, disabled }: {
  frame: Frame; index: number; length: number; move: FrameControls['move']; disabled: boolean
}) {
  return <div className="order-buttons">
    <button className="icon-btn" aria-label={`Кадр ${two(index + 1)} раньше`} disabled={disabled || index === 0} onClick={() => move(frame.id, index - 1)}>←</button>
    <button className="icon-btn" aria-label={`Кадр ${two(index + 1)} позже`} disabled={disabled || index === length - 1} onClick={() => move(frame.id, index + 1)}>→</button>
  </div>
}

function useSorting(move: FrameControls['move']) {
  const source = useRef<string | null>(null)
  return {
    handle: (id: string) => ({
      draggable: true,
      onDragStart(event: React.DragEvent) {
        source.current = id
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', '')
      },
      onDragEnd() { source.current = null },
    }),
    target: (index: number) => ({
      onDragOver(event: React.DragEvent) { if (source.current) event.preventDefault() },
      onDrop(event: React.DragEvent) {
        if (!source.current) return
        event.preventDefault()
        move(source.current, index)
        source.current = null
      },
    }),
  }
}

function Upload({ project, sources, importing, rejected, choose, move, onContinue, children }: FrameControls & {
  project: Project; sources: ReadonlyMap<string, Source>; importing: boolean
  rejected: session.Rejected[]; onContinue: () => void; children: ReactNode
}) {
  const [dragging, setDragging] = useState(false)
  const sort = useSorting(move)
  const count = project.frames.length
  return <main className="shell public-page upload">
    <p className="eyebrow">{templateFor(project.template.id).name}</p>
    <h1>Загрузите скриншоты</h1>
    <div className="page-heading"><p className="lede">Расположите исходники в том порядке, в котором они появятся в серии.</p>
      <small className="count-chip" role="status">{importing ? 'Проверяем файлы…' : `Принято ${count} из 10`}</small></div>
    <div className={`drop-zone ${!count ? 'empty' : ''} ${dragging ? 'dragging' : ''}`}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }}
      onDrop={event => {
        event.preventDefault()
        setDragging(false)
        void session.importFiles(Array.from(event.dataTransfer.files))
      }}>
      <div className="drop-copy"><span className="upload-icon" aria-hidden="true">↑</span><div>
        <strong>Перетащите файлы сюда</strong><p>PNG или JPEG · до 12 МБ, 16 Мп и 8192 px по стороне</p>
      </div></div>
      <button disabled={importing} onClick={() => choose()}>＋ Выбрать файлы</button>
    </div>
    <div className="upload-grid">
      {project.frames.map((frame, index) => {
        const source = sources.get(frame.sourceId)
        if (!source) return null
        return <article key={frame.id} className="upload-card" {...sort.target(index)}>
          <div className="card-top"><code className="count-chip">{two(index + 1)}</code>
            <button className="plain handle" aria-label="Перетащить кадр" {...sort.handle(frame.id)}>⠿</button></div>
          <div className="source-thumb"><SourcePicture source={source} /></div>
          <strong className="filename" title={source.name}>{source.name}</strong><small>{source.width} × {source.height} px</small>
          <button disabled={importing} onClick={() => choose(frame.id)}>Заменить</button>
          <div className="card-actions">
            <OrderButtons frame={frame} index={index} length={count} move={move} disabled={importing} />
            <button className="plain" aria-label={`Удалить кадр ${two(index + 1)}`} disabled={importing} onClick={() => void session.command({ type: 'remove', id: frame.id })}>Удалить</button>
          </div>
        </article>
      })}
    </div>
    <RejectedFiles entries={rejected} choose={choose} />
    <div className="page-heading upload-next">
      <p role="status">{count < 3 ? `Для перехода в редактор добавьте ещё ${3 - count}.` :
        count === maxFrames ? 'Достигнут предел серии — 10 кадров.' : 'Перетащите карточки за ручки, чтобы изменить порядок.'}</p>
      <button className="primary" disabled={importing || !validCount(count)} onClick={onContinue}>Продолжить</button>
    </div>
    <div className="actions">{children}</div>
  </main>
}

function Editor({ project, sources, frame, select, importing, prototype, choose, move, undo, redo, projectName, children }: FrameControls & {
  project: Project; sources: ReadonlyMap<string, Source>; frame?: Frame; select: (id: string) => void
  importing: boolean; prototype: boolean; undo: boolean; redo: boolean; projectName?: string; children: ReactNode
}) {
  const count = project.frames.length
  const index = frame ? project.frames.indexOf(frame) : -1
  const source = frame && sources.get(frame.sourceId)
  const hasCrop = Boolean(frame?.detail && frame.detail.sourceId === source?.id)
  const [cropOpen, setCropOpen] = useState(false)
  const [zoom, setZoom] = useState(0)
  const strip = useRef<HTMLDivElement>(null)
  const [warnings, setWarnings] = useState<{ id: string; messages: string[] }>()
  const sort = useSorting(move)
  const first = project.series.gradientOverride?.first ?? gradientStops(project.template.id).first
  const [hex, setHex] = useState(first)
  useEffect(() => setHex(first), [first])
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [frame?.id])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (prototype || cropOpen || (!event.ctrlKey && !event.metaKey) ||
        (event.target instanceof HTMLElement && event.target.matches('input, textarea, [contenteditable]'))) return
      if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
        event.preventDefault()
        void session.stepHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'future' : 'past')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [prototype, cropOpen])
  const applyColor = (color: string, grouped = false) => {
    if (/^#[0-9a-f]{6}$/i.test(color)) void session.command({
      type: 'gradient', value: overrideGradient(project.template.id, color),
    }, grouped ? 'color' : undefined)
  }
  return <main className="editor">
    <aside className="sources-panel">
      <h2>Исходники</h2><p className="caption">Загружено · {count} из 10</p>
      <div className="source-list">
        {project.frames.map((item, position) => {
          const source = sources.get(item.sourceId)
          return source && <button className={`source-row ${frame?.id === item.id ? 'chosen' : ''}`} key={item.id} onClick={() => select(item.id)}>
            <SourcePicture source={source} /><strong title={source.name}>{source.name}</strong><code>{two(position + 1)}</code>
          </button>
        })}
      </div>
      {!prototype && <button className="add-source" disabled={importing || count >= maxFrames} onClick={() => choose()}>{importing ? 'Проверяем файлы…' : '＋ Добавить файл'}</button>}
    </aside>
    <section className="workspace">
      <div className="editor-toolbar"><div><h2>{projectName ?? (project.series.appName ? `Серия «${project.series.appName}»` : 'Серия без названия')}</h2>
        <small>{templateFor(project.template.id).name} · {count} кадров</small></div>
        {!prototype && <div className="actions">
          <button className="icon-btn" aria-label="Отменить действие" disabled={importing || !undo} onClick={() => void session.stepHistory('past')}>↶</button>
          <button className="icon-btn" aria-label="Повторить действие" disabled={importing || !redo} onClick={() => void session.stepHistory('future')}>↷</button>
          <button onClick={() => setZoom(0)}>Вся серия</button>
        </div>}
      </div>
      <div className="editor-stage">
        <p className="canvas-label">Холст / 1080 × 1920 px</p>
        <div className="editor-strip" ref={strip} style={{ '--zoom': 1 + zoom * 0.25 } as React.CSSProperties} role="listbox" aria-label="Кадры серии">
          {project.frames.map((item, position) => {
            const source = sources.get(item.sourceId)
            const primary = frame?.id === item.id
            return source && <div className={`editor-frame ${primary ? 'selected' : ''}`} key={item.id} role="option"
              aria-selected={primary} tabIndex={0} onClick={() => select(item.id)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(item.id) } }}
              {...sort.target(position)} {...(!prototype && !importing ? sort.handle(item.id) : {})}>
              <FramePicture target={{ project, frame: item, source, index: position }} primary={primary}
                onWarnings={primary ? messages => setWarnings({ id: item.id, messages }) : undefined} />
              <code>{two(position + 1)}</code>
            </div>
          })}
          {!count && <p>Добавьте исходники, чтобы собрать серию.</p>}
        </div>
        <div className="stage-footer">
          <small>{frame ? `Кадр ${two(index + 1)} выбран` : 'Кадры не добавлены'}</small>
          <div className="actions">
            <button className="icon-btn" disabled={zoom <= -2} aria-label="Уменьшить масштаб" onClick={() => setZoom(zoom - 1)}>−</button>
            <code>{Math.round(14 * (1 + zoom * 0.25))}%</code>
            <button className="icon-btn" disabled={zoom >= 6} aria-label="Увеличить масштаб" onClick={() => setZoom(zoom + 1)}>＋</button>
            <button className="icon-btn" aria-label="Сбросить масштаб" onClick={() => setZoom(0)}>⛶</button>
          </div>
        </div>
      </div>
    </section>
    <aside className="settings-panel">
      <h2>Настройки</h2><p className="caption">{templateFor(project.template.id).name}</p>
      {frame && <section>
        <h3>Кадр {two(index + 1)}</h3>
        <label>Заголовок кадра<textarea value={frame.title} rows={3} readOnly={prototype} disabled={importing}
          onBlur={() => void session.save()} onChange={event => void session.command({
            type: 'text', id: frame.id, field: 'title', value: event.target.value,
          }, `title:${frame.id}`)} /></label>
        {project.template.id === 'offset' && <label>Боковая подпись<textarea value={frame.sideText ?? ''} rows={3}
          readOnly={prototype} disabled={importing} onBlur={() => void session.save()}
          onChange={event => void session.command({
            type: 'text', id: frame.id, field: 'sideText', value: event.target.value,
          }, `sideText:${frame.id}`)} /></label>}
        <label>Исходный экран <span className="source-name">{sources.get(frame.sourceId)?.name}</span></label>
        {!prototype && <><button disabled={importing} onClick={() => choose(frame.id)}>Заменить исходник</button>
          {project.template.id === 'detail' && source && <>
            <button disabled={importing} onClick={() => setCropOpen(true)}>{hasCrop ? 'Изменить область увеличения' : 'Выбрать область увеличения'}</button>
            {hasCrop && <button className="plain" disabled={importing} onClick={() => void session.command({
              type: 'crop', id: frame.id, source, rect: null,
            })}>Убрать выноску</button>}
            {cropOpen && <CropDialog key={source.id} source={source} initial={hasCrop ? frame.detail?.rect : undefined}
              onClose={() => setCropOpen(false)} onApply={rect => {
                setCropOpen(false)
                void session.command({ type: 'crop', id: frame.id, source, rect })
              }} />}
          </>}
          <div className="card-actions"><OrderButtons frame={frame} index={index} length={count} move={move} disabled={importing} />
            <button className="plain" disabled={importing} onClick={() => void session.command({ type: 'remove', id: frame.id })}>Удалить кадр</button></div></>}
      </section>}
      <section>
        <h3>Вся серия</h3><p className="caption">Настройки для всех кадров</p>
        <label>Имя приложения<input value={project.series.appName} readOnly={prototype} disabled={importing}
          onBlur={() => void session.save()} onChange={event => void session.command({
            type: 'appName', value: event.target.value,
          }, 'appName')} /></label>
        <label htmlFor="hex">Цвет серии</label>
        <div className="swatches">
          {['#2547ED', '#215E50', '#F79478', '#8A63B7', '#172820'].map((color, i) => <button key={color} type="button"
            className={first === color ? 'chosen' : ''} aria-label={['Синий', 'Зелёный', 'Персиковый', 'Лиловый', 'Тёмный'][i]}
            style={{ backgroundColor: color }} disabled={prototype || importing} onClick={() => applyColor(color)} />)}
        </div>
        <input id="hex" className="hex" value={hex} maxLength={7} readOnly={prototype} disabled={importing}
          onBlur={() => { setHex(first); void session.save() }} onChange={event => {
            setHex(event.target.value)
            applyColor(event.target.value, true)
          }} />
        {!prototype && <button className="plain" disabled={!project.series.gradientOverride || importing}
          onClick={() => void session.command({ type: 'gradient', value: null })}>Сбросить цвет</button>}
      </section>
      {warnings?.id === frame?.id && warnings?.messages.map(message => <p role="status" className="alert" key={message}>{message}</p>)}
      {children}
    </aside>
  </main>
}

function Preview({ project, sources, prototype, onEdit, onExport }: {
  project: Project; sources: ReadonlyMap<string, Source>; prototype: boolean; onEdit: () => void; onExport: () => void
}) {
  const [position, setPosition] = useState(0)
  const rail = useRef<HTMLDivElement>(null)
  const name = project.series.appName || 'Без названия'
  return <main className="preview shell">
    <div>
      <p className="eyebrow">{name} · {templateFor(project.template.id).name}</p>
      <h1>Предпросмотр<br />в RuStore</h1>
      <p className="lede">Посмотрите, как серия будет выглядеть в карточке приложения на телефоне.</p>
      <div className="actions">
        <button onClick={onEdit}>Вернуться к редактированию</button>
        <button className="primary" disabled={!validCount(project.frames.length)} onClick={onExport}>Экспорт</button>
      </div>
      <section className="preview-series">
        <div className="board-heading"><strong>Вся серия</strong><small>{project.frames.length} КАДРОВ</small></div>
        <div className="mini-strip">{project.frames.map((frame, index) => {
          const source = sources.get(frame.sourceId)
          return source && <button key={frame.id} className="plain" aria-label={`Показать кадр ${two(index + 1)}`} onClick={() => {
            const item = rail.current?.children[index] as HTMLElement | undefined
            if (item && rail.current) rail.current.scrollTo({ left: item.offsetLeft, behavior: 'smooth' })
          }}><FramePicture target={{ project, frame, source, index }} /></button>
        })}</div>
      </section>
    </div>
    <div className="phone-stage">
      <p className="canvas-label">Карточка приложения</p>
      <div className="phone">
        <div className="phone-status"><strong>9:41</strong><i></i><span>▪ ▰</span></div>
        <div className="store-header"><strong>RuStore</strong></div>
        <div className="store-content">
          <div className="app-identity">{prototype ? <img src={punktIcon} alt="" /> : <span aria-hidden="true">{Array.from(name)[0]}</span>}
            <div><h2>{name}</h2>{prototype && <p>Планировщик задач</p>}</div></div>
          <div className="store-install">Установить</div>
          <h3>Скриншоты</h3>
          <div className="phone-rail" ref={rail} tabIndex={0} aria-label="Лента скриншотов" onScroll={event => {
            const node = event.currentTarget
            const width = (node.children[0] as HTMLElement | undefined)?.offsetWidth ?? 1
            setPosition(Math.min(node.children.length - 1, Math.round(node.scrollLeft / (width + 8))))
          }}>
            {project.frames.map((frame, index) => {
              const source = sources.get(frame.sourceId)
              return source && <div className="phone-slide" key={frame.id}><FramePicture target={{ project, frame, source, index }} /></div>
            })}
          </div>
          <div className="rail-dots" aria-hidden="true">{project.frames.map((frame, i) => <i key={frame.id} className={i === position ? 'active' : ''} />)}</div>
          <div className="store-about"><strong>О приложении</strong>{prototype && <p>Задачи, проекты и таймер фокуса.</p>}</div>
        </div>
        <div className="home-indicator" />
      </div>
    </div>
  </main>
}

createRoot(document.getElementById('root')!).render(<App />)
