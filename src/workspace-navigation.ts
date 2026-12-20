import { useRef, useState } from 'react'
import * as session from './editor/editor-session'
import type { ExportTextField } from './export/export'
import { canExport } from './templates/output-frames'

export type View = 'admin' | 'requirements' | 'offer' | 'agreement' | 'privacy' | 'contacts' | 'help' | 'pricing' | 'home' | 'catalog' | 'template' | 'upload' | 'editor' | 'series-texts' | 'preview' | 'account' | 'projects' | 'new-project'
export type ExportCorrection = { slot: string } | { text: ExportTextField & { frameId: string } }
type Screen = { view: View; correction?: ExportCorrection; exporting: boolean }

export function useWorkspaceNavigation(initial: View) {
  const [screen, setScreen] = useState<Screen>({ view: initial, exporting: false })
  const [selected, setSelected] = useState('')
  const exportButton = useRef<HTMLButtonElement>(null)
  const firstAssignment = useRef<HTMLButtonElement>(null)
  function show(view: View, correction?: ExportCorrection) {
    setScreen({ view, correction, exporting: false })
    window.scrollTo(0, 0)
  }
  function resetExport() {
    setScreen(current => ({ view: current.view === 'new-project' || current.view === 'account' || current.view === 'admin' ? 'home' : current.view, exporting: false }))
  }
  function openExport() {
    void session.save()
    setScreen(current => ({ ...current, exporting: true }))
  }
  function closeExport() {
    setScreen(current => ({ ...current, exporting: false }))
    requestAnimationFrame(() => exportButton.current?.focus())
  }
  function returnToExport() {
    void session.save()
    const { snapshot, sources } = session.getState()
    const ready = Boolean(snapshot && canExport(snapshot.project, sources))
    setScreen({ view: 'preview', exporting: ready })
    window.scrollTo(0, 0)
    if (!ready) requestAnimationFrame(() => firstAssignment.current?.focus())
  }
  return { ...screen, selected, setSelected, show, resetExport, openExport, closeExport, returnToExport, exportButton, firstAssignment }
}
