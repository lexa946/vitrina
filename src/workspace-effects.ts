import { updateHead } from './seo'
import { useState, useLayoutEffect, useEffect, type RefObject } from 'react'
import { track } from './analytics'
import { work } from './rendering/worker-client'
import { paths, route, templatePath, titles } from './routes'
import type { View } from './workspace-navigation'
import { canEditProject, type Project, type TemplateId } from './model'
import type { Credentials } from './cabinet/api'
import * as cloud from './cabinet/session'
import * as session from './editor/editor-session'
import { selectableTemplates, templateFor } from './templates/templates'

export function useActivity(initialPage: View | undefined, view: View, prototype: boolean, project?: Project) {
  useEffect(() => { if (initialPage !== 'admin') track('visit') }, [])
  useEffect(() => {
    if (!prototype && (view === 'home' || view === 'catalog' || view === 'pricing')) track(view)
    if (!prototype && view === 'pricing') {
      const source = new URLSearchParams(location.search).get('from')
      if (source === 'limit') track('pricing_limit')
      else if (source === 'locked') track('pricing_locked')
      else if (!document.referrer.startsWith(location.origin + '/templates/')) track('pricing_direct')
    }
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
}

export function useCapabilities() {
  const [capabilityError, setCapabilityError] = useState('')
  const [capabilityAttempt, setCapabilityAttempt] = useState(0)
  const [checking, setChecking] = useState(true)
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
  return { checking, capabilityError, setCapabilityAttempt }
}

type LocationState = {
  view: View
  prototype: boolean
  templateId: TemplateId
  hosted: boolean
  project?: Project
  workspace: boolean
  navigate: (next: View) => void
}

function browserLocation({ view, templateId, prototype, project, hosted, workspace }: Omit<LocationState, 'navigate'>) {
  const path = view === 'template' ? templatePath(templateId) : paths[view]
  const title = view === 'template' ? templateFor(templateId).name : titles[view]
  const documentTitle = title ? title + ' — СкринПак' : 'СкринПак — скриншоты для RuStore'
  const url = path + (prototype ? '#prototype' : '')
  const entry = workspace && hosted ? { cloudId: project?.id } :
    view === 'upload' && project ? { template: project.template.id } : null
  return { path, title: documentTitle, url, entry }
}

export function useBrowserHistory(
  { view, prototype, templateId, hosted, project, workspace, navigate }: LocationState,
  setPrototype: (demo: boolean) => void, setDemoError: (error: string) => void, setTemplateId: (id: TemplateId) => void
) {
  useLayoutEffect(() => {
    const { path, title, url, entry } = browserLocation({ view, templateId, prototype, project, hosted, workspace })
    updateHead(path, title)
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
}

export function useRestoreProject(
  { view, prototype, templateId, project, workspace, navigate }: LocationState,
  auth: Credentials | null, authWork: RefObject<AbortController>, identityReady: boolean,
  onAuthError: (reason: unknown) => void, setSelected: (id: string) => void
) {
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
  return cloudId
}
