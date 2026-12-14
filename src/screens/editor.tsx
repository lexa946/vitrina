import { SourceRow } from '../editor/source-row'
import { FitDialog } from '../editor/editor-dialogs'
import { frameRenderKey } from '../rendering/frame-render-key'
import { FrameSeriesSettings } from '../editor/frame-series-settings'
import { frameTextFields, overflowFor } from '../editor/frame-text-fields'
import type { RenderTarget } from '../rendering/render'
import type { RenderWarning } from '../rendering/render-warning'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CabinetIcon } from '../cabinet/visual'
import { TemplateSwitch } from '../editor/editor-dialogs'
import { frameBatch } from '../rendering/frame-batch'
import * as session from '../editor/editor-session'
import { maxFrames, outputCount, type Frame, type Project, type Source } from '../model'
import { paletteOverrides } from '../series-composition'
import { outputPlan } from '../templates/output-frames'
import { renderWarningMessage } from '../rendering/render-warning'
import { hasSourceAssignments } from '../templates/template-registry'
import { assignSlot, slotNumbers } from '../templates/series-layout'
import { FileName, CompositionSettingsPanel } from '../editor/composition-settings'
import { FramePicture, SourcePicture } from '../rendering/pictures'
import { editorV2Write, seriesCatalogUrl, templateFor, two } from '../templates/templates'
import { useSorting, type FrameControls } from '../editor/frame-controls'

export function Editor({ project, sources, frame, selected, select, importing, prototype, choose, undo, redo, projectName, onRename, onUpload, onTexts, mobile, status, requestSlot, children }: Pick<FrameControls, 'choose'> & {
  project: Project; sources: ReadonlyMap<string, Source>; frame?: Frame; selected: string; select: (id: string) => void
  importing: boolean; prototype: boolean; undo: boolean; redo: boolean; projectName?: string; onUpload?: () => void;
  onRename?: () => void; onTexts: () => void; children: ReactNode; mobile: boolean; status?: ReactNode
  requestSlot?: string
}) {
  const count = project.frames.length
  const id = project.template.id
  const v3 = hasSourceAssignments(id) ? id : undefined
  const plan = outputPlan(project, sources)
  const outputs = plan.targets
  const total = outputCount(project)
  const selectedOutput = v3 ? Math.max(0, outputs.findIndex(target => target.frame.id === selected)) : -1
  const emptyIndex = selected?.startsWith('empty-') ? Number(selected.slice(6)) : -1
  const activeOutput = v3 ? outputs[selectedOutput] : outputs.find(target => target.frame.id === selected)
    ?? outputs[emptyIndex] ?? outputs.find(target => target.frame === frame) ?? outputs[0]
  const [tab, setTab] = useState<'frames' | 'settings'>(requestSlot === undefined ? 'frames' : 'settings')
  const [sourceTab, setSourceTab] = useState<'sources' | 'assignments'>(requestSlot ? 'assignments' : 'sources')
  const slots = plan.layout?.slots ?? []
  const [editing, setEditing] = useState<string>()
  const editedFrame = project.frames.find(item => item.id === editing)
  const editedSource = editedFrame && sources.get(editedFrame.sourceId)
  const editedSlot = slots.find(slot => slot.frame?.id === editing)
  useEffect(() => {
    if (requestSlot) { setTab('frames'); setSourceTab('assignments') }
  }, [requestSlot])
  useEffect(() => {
    if (requestSlot) document.querySelector<HTMLElement>(`[data-slot="${requestSlot}"]`)?.focus()
  }, [requestSlot, tab])
  const mobileFrame = mobile && activeOutput ? slots.find(slot => slot.tiles.includes(activeOutput.index + 1))?.frame : undefined
  const mobileSource = activeOutput?.source ?? (mobileFrame && sources.get(mobileFrame.sourceId))
  useEffect(() => {
    if (!v3 && activeOutput && activeOutput.frame.id !== selected) select(activeOutput.frame.id)
  }, [v3, activeOutput, selected, select])
  const [comparison, setComparison] = useState<Project>()
  const [zoom, setZoom] = useState(0)
  const stage = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const canvas = stage.current
    const frames = strip.current
    if (mobile || !canvas || !frames) return
    const scrollFrames = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || frames.scrollWidth <= frames.clientWidth) return
      event.preventDefault()
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? frames.clientWidth : 1
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      frames.scrollLeft += delta * unit
    }
    canvas.addEventListener('wheel', scrollFrames, { passive: false })
    return () => canvas.removeEventListener('wheel', scrollFrames)
  }, [mobile])
  const panning = useRef<number | null>(null)
  const [warnings, setWarnings] = useState<{ target: RenderTarget; warnings: RenderWarning[] }>()
  const assign = async (id: string, to: number) => {
    const changed = await session.command({ type: 'assignFrame', id, to })
    if (changed && !outputs[to]?.source) select(id)
  }
  const sort = useSorting(assign)
  const frameWarnings = warnings && activeOutput && frameRenderKey(warnings.target) === frameRenderKey(activeOutput) ? warnings.warnings : []
  const textColor = project.series.textColor
  const colors = JSON.stringify([project.id, id, project.series.gradientOverride, textColor, project.series.frameColors,
    project.series.palettes?.[id], project.series.v3?.palette, paletteOverrides(project.series.v3)])
  const batch = useMemo(() => frameBatch(strip), [colors])
  useEffect(() => {
    const rail = strip.current
    const item = rail?.querySelector('[aria-selected="true"]')
    if (!rail || !item) return
    if (!mobile) {
      item.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return
    }
    // Keep the mobile page in place while bringing the thumbnail into view.
    const bounds = rail.getBoundingClientRect()
    const frame = item.getBoundingClientRect()
    if (frame.left < bounds.left) rail.scrollLeft += frame.left - bounds.left
    else if (frame.right > bounds.right) rail.scrollLeft += frame.right - bounds.right
  }, [activeOutput?.frame.id, selectedOutput, mobile])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open]') || comparison || (!event.ctrlKey && !event.metaKey) ||
        (event.target instanceof HTMLElement && event.target.matches('input, textarea, [contenteditable]'))) return
      if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
        event.preventDefault()
        void session.stepHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'future' : 'past')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [comparison])
  const templateAction = editorV2Write && <button className="series-template" type="button" disabled={importing}
    onClick={() => setComparison(project)}>
    <img src={seriesCatalogUrl(id)} alt="" width={58} height={42} />
    Сменить шаблон
  </button>
  return <main className={`editor ${onUpload ? 'cabinet-editor' : ''}`}>
    <aside className="sources-panel" hidden={mobile && tab === 'settings'}>
      <div className="source-panel-tabs" role="tablist" aria-label="Исходники и назначения">
        <button type="button" role="tab" aria-selected={sourceTab === 'sources'} onClick={() => setSourceTab('sources')}>Исходники</button>
        <button type="button" role="tab" aria-selected={sourceTab === 'assignments'} onClick={() => setSourceTab('assignments')}>Назначения</button>
      </div>
      {sourceTab === 'sources' && <>{!onUpload && <p className="caption">{`Загружено · ${count} из 10`}</p>}
      <div className="source-list">
        {project.frames.map(item => {
          const position = outputs.findIndex(target => target.frame.id === item.id)
          const source = sources.get(item.sourceId)
          const positions = slots.find(slot => slot.frame?.id === item.id)?.tiles
          return source && <SourceRow key={item.id + ':' + source.id} source={source} frameId={item.id}
            chosen={v3 ? Boolean(positions?.includes(selectedOutput + 1)) : activeOutput?.frame.id === item.id}
            position={v3 ? positions?.length ? `${positions.length > 1 ? 'Кадры' : 'Кадр'} ${positions.map(two).join('–')}` : 'Вне серии' : position >= 0 ? `Кадр ${two(position + 1)}` : 'Вне серии'}
            edit={() => setEditing(item.id)} importing={importing}
            remove={prototype ? undefined : () => void session.command({ type: 'remove', id: item.id })}
            select={() => {
              if (!v3 && position < 0) setSourceTab('assignments')
              else if (!v3) select(item.id)
              else if (positions?.length) select(`output-${positions[0]}`)
            }} />
        })}
      </div>
      {!prototype && <button className="add-source" disabled={importing || count >= maxFrames} onClick={() => choose()}>{importing ? 'Проверяем файлы…' : '＋ Добавить файл'}</button>}</>}
      {v3 && sourceTab === 'assignments' && <div className="source-assignments">{slots.map(slot => <label key={slot.key}>
        {slot.tiles.length > 1 ? 'Кадры' : 'Кадр'} {slotNumbers(slot)}
        <select data-slot={slot.key} value={slot.frame?.id ?? ''} disabled={importing} onChange={event =>
          void session.command({ type: 'v3', value: { count: outputs.length, ...project.series.v3,
            slots: assignSlot(project, v3, slot.key, event.target.value) } })}>
          <option value="" disabled>Назначить исходник</option>
          {project.frames.map(item => <option key={item.id} value={item.id}>{sources.get(item.sourceId)?.name}</option>)}
        </select></label>)}</div>}
      {!v3 && sourceTab === 'assignments' && <div className="source-assignments">{outputs.map(({ frame: item }, position) => <label key={item.id}>
        Кадр {two(position + 1)}
        <select data-slot={position} value={item.sourceId ? item.id : ''} disabled={importing} onChange={event => assign(event.target.value, position)}>
          {!item.sourceId && <option value="" disabled>Назначить исходник</option>}
          {project.frames.map(candidate => <option key={candidate.id} value={candidate.id}>{sources.get(candidate.sourceId)?.name}</option>)}
        </select></label>)}</div>}
    </aside>
    <section className="workspace">
      <div className="editor-toolbar"><div><div className="editor-project-heading">
        <h2 title={projectName}>{projectName ?? (project.series.appName ? `Серия «${project.series.appName}»` : 'Серия без названия')}</h2>
        {onRename && <button className="icon-btn plain" type="button" onClick={onRename} disabled={importing}
          aria-label="Переименовать проект" title="Переименовать проект"><CabinetIcon name="rename" /></button>}
      </div>
        <small>{templateFor(project.template.id).name} · {total} кадров</small>{mobile && status}</div>
        <div className="actions">
          <button className="icon-btn" aria-label="Отменить действие" disabled={importing || !undo} onClick={() => void session.stepHistory('past')}>↶</button>
          <button className="icon-btn" aria-label="Повторить действие" disabled={importing || !redo} onClick={() => void session.stepHistory('future')}>↷</button>
        </div>
      </div>
      {mobile && <>
        {activeOutput && <div className="mobile-current-frame">
          {mobileSource && <SourcePicture source={mobileSource} />}
          <div><strong>Кадр {two(activeOutput.index + 1)}</strong>
            <span>{two(activeOutput.index + 1)} из {two(total)}{mobileSource && <> · <FileName name={mobileSource.name} /></>}</span></div>
        </div>}
        <div className="mobile-editor-tabs" role="group" aria-label="Панели редактора">
          <button type="button" aria-pressed={tab === 'frames'} onClick={() => setTab('frames')}>Кадры</button>
          <button type="button" aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>Настройки</button>
        </div>
        {tab === 'frames' && activeOutput && <div className="mobile-editor-picture">
          <FramePicture key={activeOutput.frame.id} target={activeOutput} width={432} priority={5} retain />
        </div>}
      </>}
      <div className="editor-stage" ref={stage} hidden={mobile && tab === 'settings'}
        onPointerDown={event => { if (!mobile && event.altKey && event.button === 0) { panning.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault() } }}
        onPointerMove={event => { if (panning.current === event.pointerId && strip.current) { strip.current.scrollLeft -= event.movementX; strip.current.scrollTop -= event.movementY } }}
        onPointerUp={event => { if (panning.current === event.pointerId) { panning.current = null; event.currentTarget.releasePointerCapture(event.pointerId) } }}
        onPointerCancel={() => { panning.current = null }}>
        <p className="canvas-label">Холст / 1080 × 1920 px</p>
        <div className="editor-strip" ref={strip} style={{ '--zoom': 1 + zoom * 0.25 } as React.CSSProperties} role="listbox" aria-label="Кадры серии">
          {outputs.map(target => {
            const { frame: item, index: position } = target
            const primary = v3 ? position === selectedOutput : activeOutput?.frame.id === item.id
            return <div className={`editor-frame ${primary ? 'selected' : ''}`} key={item.id} role="option"
              aria-selected={primary} tabIndex={0} onClick={() => select(item.id)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(item.id) } }}
              {...(!v3 ? sort.target(position) : {})} {...(!v3 && target.source && !importing ? sort.handle(item.id) : {})}>
              <FramePicture target={target} primary={primary} retain batch={batch}
                onRendered={primary ? (warnings, rendered) => setWarnings({ target: rendered, warnings }) : undefined} />
              <code>{two(position + 1)}</code>
            </div>
          })}

          {!count && <p>Добавьте исходники, чтобы собрать серию.</p>}
        </div>
        <div className="stage-footer">
          <small>{activeOutput ? `Кадр ${two(activeOutput.index + 1)} выбран` : 'Кадры не добавлены'}</small>
          <div className="actions">
            <button className="icon-btn" disabled={zoom <= -2} aria-label="Уменьшить масштаб" onClick={() => setZoom(zoom - 1)}>−</button>
            <code>{Math.round(14 * (1 + zoom * 0.25))}%</code>
            <button className="icon-btn" disabled={zoom >= 6} aria-label="Увеличить масштаб" onClick={() => setZoom(zoom + 1)}>＋</button>
            <button className="icon-btn" aria-label="Сбросить масштаб" onClick={() => setZoom(0)}>⛶</button>
          </div>
        </div>
      </div>
    </section>
    <aside className="settings-panel" hidden={mobile && tab === 'frames'}>
      <h2>Настройки</h2>
      <div className="v3-settings">
        {v3 && activeOutput ? <CompositionSettingsPanel key={v3} id={v3} target={activeOutput} importing={importing} templateAction={templateAction} onTexts={onTexts}
          warnings={frameWarnings} /> :
          <FrameSeriesSettings key={id} project={project} target={activeOutput} importing={importing}
            warnings={frameWarnings} templateAction={templateAction} onTexts={onTexts} />}
      </div>
      {frameWarnings.filter(warning => !activeOutput || !frameTextFields(activeOutput).some(field => overflowFor([warning], field)))
        .map(warning => <p role="status" className="alert" key={renderWarningMessage(warning)}>{renderWarningMessage(warning)}</p>)}
      {children}
    </aside>
    {comparison && <TemplateSwitch key={comparison.id + comparison.template.id} project={comparison} sources={sources}
      close={() => setComparison(undefined)} confirm={id => {
        const latest = session.getState().snapshot?.project
        if (latest && latest !== comparison) { setComparison(latest); return }
        setComparison(undefined)
        void session.command({ type: 'template', id, base: comparison })
      }} />}
    {editedFrame && editedSource && <FitDialog key={editedFrame.id + editedSource.id} project={project}
      frame={editedFrame} source={editedSource}
      v3={v3 && slots.length ? { index: (editedSlot?.tiles[0] ?? 1) - 1, phone: (editedSlot ?? slots[0]).phone,
        sources, tiles: editedSlot?.tiles, outside: !editedSlot } : undefined}
      close={() => { setEditing(undefined); requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`[data-edit-frame="${editedFrame.id}"]`)?.focus()) }} confirm={(value, replacement) => {
        setEditing(undefined)
        requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-edit-frame="${editedFrame.id}"]`)?.focus())
        void session.command(replacement ? { type: 'replaceFit', id: editedFrame.id, source: replacement,
          template: id, value } : { type: 'fit', id: editedFrame.id, source: editedSource, template: id, value })
      }} />}
  </main>
}
