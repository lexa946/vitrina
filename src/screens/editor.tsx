import { SourceRow } from '../editor/source-row'
import { frameRenderKey } from '../rendering/frame-render-key'
import { LegacySettings } from '../editor/legacy-settings'
import { frameTextFields, overflowFor } from '../editor/frame-text-fields'
import type { RenderTarget } from '../rendering/render'
import type { RenderWarning } from '../rendering/render-warning'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { CabinetIcon } from '../cabinet/visual'
import { TemplateSwitch } from '../editor/editor-dialogs'
import { frameBatch } from '../rendering/frame-batch'
import * as session from '../editor/editor-session'
import { maxFrames, paletteOverrides, type Frame, type Project, type Source } from '../model'
import { outputFrames } from '../templates/output-frames'
import { renderWarningMessage } from '../rendering/render-warning'
import { isV3Template } from '../templates/template-registry'
import { resolveV3 } from '../templates/v3-layout'
import { FileName, V3SettingsPanel } from '../editor/v3-settings'
import { FramePicture, SourcePicture } from '../rendering/pictures'
import { editorV2Write, templateFor, two } from '../templates/templates'
import { useSorting, type FrameControls } from '../editor/frame-controls'

export function Editor({ project, sources, frame, selected, select, importing, prototype, choose, chooseSlot, move, undo, redo, projectName, onRename, onUpload, onTexts, mobile, status, requestSlot, children }: FrameControls & {
  project: Project; sources: ReadonlyMap<string, Source>; frame?: Frame; selected: string; select: (id: string) => void
  importing: boolean; prototype: boolean; undo: boolean; redo: boolean; projectName?: string; onUpload?: () => void;
  onRename?: () => void; onTexts: () => void; children: ReactNode; mobile: boolean; status?: ReactNode
  requestSlot?: string; chooseSlot: (frame?: string, slot?: string) => void
}) {
  const count = project.frames.length
  const id = project.template.id
  const v3 = isV3Template(id) ? id : undefined
  const outputs = outputFrames(project, sources)
  const selectedOutput = v3 ? Math.max(0, outputs.findIndex(target => target.frame.id === selected)) : -1
  const activeOutput = v3 ? outputs[selectedOutput] : outputs.find(target => target.frame === frame)
  const [tab, setTab] = useState<'frames' | 'settings'>(requestSlot === undefined ? 'frames' : 'settings')
  const slots = v3 ? resolveV3(project, v3).slots : []
  const mobileFrame = mobile && activeOutput ? slots.find(slot => slot.tiles.includes(activeOutput.index + 1))?.frame : undefined
  const mobileSource = activeOutput?.source ?? (mobileFrame && sources.get(mobileFrame.sourceId))
  const index = frame ? project.frames.indexOf(frame) : -1
  const [comparison, setComparison] = useState<Project>()
  const [zoom, setZoom] = useState(0)
  const strip = useRef<HTMLDivElement>(null)
  const [warnings, setWarnings] = useState<{ target: RenderTarget; warnings: RenderWarning[] }>()
  const sort = useSorting(move)
  const frameWarnings = warnings && activeOutput && frameRenderKey(warnings.target) === frameRenderKey(activeOutput) ? warnings.warnings : []
  const textColor = project.series.textColor
  const colors = JSON.stringify([project.id, id, project.series.gradientOverride, textColor,
    project.series.v3?.palette, paletteOverrides(project.series.v3)])
  const batch = useMemo(() => frameBatch(strip), [colors])
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [frame?.id, selectedOutput])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (prototype || document.querySelector('dialog[open]') || comparison || (!event.ctrlKey && !event.metaKey) ||
        (event.target instanceof HTMLElement && event.target.matches('input, textarea, [contenteditable]'))) return
      if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
        event.preventDefault()
        void session.stepHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'future' : 'past')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [prototype, comparison])
  return <main className={`editor ${onUpload ? 'cabinet-editor' : ''}`}>
    <aside className="sources-panel">
      <h2>Исходники</h2><p className="caption">{onUpload ? `Загружено скриншотов: ${count}` : `Загружено · ${count} из 10`}</p>
      <div className="source-list">
        {project.frames.map((item, position) => {
          const source = sources.get(item.sourceId)
          const positions = slots.find(slot => slot.frame?.id === item.id)?.tiles
          return source && <SourceRow key={item.id + ':' + source.id} source={source} v3={Boolean(v3)} cabinet={Boolean(onUpload)}
            chosen={v3 ? Boolean(positions?.includes(selectedOutput + 1)) : frame?.id === item.id}
            position={v3 ? positions?.map(two).join('–') ?? 'Вне серии' : two(position + 1)}
            select={() => { if (!v3) select(item.id); else if (positions?.length) select(`output-${positions[0]}`) }} />
        })}
      </div>
      {!prototype && <button className="add-source" disabled={importing || count >= maxFrames} onClick={() => choose()}>{importing ? 'Проверяем файлы…' : '＋ Добавить файл'}</button>}
      {onUpload && <button className="plain cabinet-upload-link" onClick={onUpload}>К загрузке</button>}
    </aside>
    <section className="workspace">
      <div className="editor-toolbar"><div><div className="editor-project-heading">
        <h2 title={projectName}>{projectName ?? (project.series.appName ? `Серия «${project.series.appName}»` : 'Серия без названия')}</h2>
        {onRename && <button className="icon-btn plain" type="button" onClick={onRename} disabled={importing}
          aria-label="Переименовать проект" title="Переименовать проект"><CabinetIcon name="rename" /></button>}
      </div>
        <small>{templateFor(project.template.id).name} · {outputs.length} кадров</small>{mobile && status}</div>
        {!prototype && <div className="actions">
          <button className="icon-btn" aria-label="Отменить действие" disabled={importing || !undo} onClick={() => void session.stepHistory('past')}>↶</button>
          <button className="icon-btn" aria-label="Повторить действие" disabled={importing || !redo} onClick={() => void session.stepHistory('future')}>↷</button>
          {editorV2Write && <button className={mobile ? undefined : 'editor-toolbar-action'} disabled={importing} onClick={() => setComparison(project)}>Сменить шаблон</button>}
          {!mobile && <button className="primary editor-toolbar-action series-texts-button" disabled={importing || !outputs.length} onClick={onTexts}><span aria-hidden="true">▤ </span>Тексты серии</button>}
        </div>}
      </div>
      {mobile && <>
        {activeOutput && <div className="mobile-current-frame">
          {mobileSource && <SourcePicture source={mobileSource} />}
          <div><strong>Кадр {two(activeOutput.index + 1)}</strong>
            <span>{two(activeOutput.index + 1)} из {two(outputs.length)}{mobileSource && <> · <FileName name={mobileSource.name} /></>}</span></div>
        </div>}
        <div className="mobile-editor-tabs" role="group" aria-label="Панели редактора">
          <button type="button" aria-pressed={tab === 'frames'} onClick={() => setTab('frames')}>Кадры</button>
          <button type="button" aria-pressed={tab === 'settings'} onClick={() => setTab('settings')}>Настройки</button>
        </div>
        {tab === 'frames' && activeOutput && <div className="mobile-editor-picture">
          <FramePicture key={activeOutput.frame.id} target={activeOutput} width={432} priority={5} retain />
        </div>}
      </>}
      <div className="editor-stage" hidden={mobile && tab === 'settings'}>
        <p className="canvas-label">Холст / 1080 × 1920 px</p>
        <div className="editor-strip" ref={strip} style={{ '--zoom': 1 + zoom * 0.25 } as React.CSSProperties} role="listbox" aria-label="Кадры серии">
          {outputs.map(target => {
            const { frame: item, index: position } = target
            const primary = v3 ? position === selectedOutput : frame?.id === item.id
            return (target.source || v3) && <div className={`editor-frame ${primary ? 'selected' : ''}`} key={item.id} role="option"
              aria-selected={primary} tabIndex={0} onClick={() => select(item.id)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(item.id) } }}
              {...(!v3 ? sort.target(position) : {})} {...(!v3 && !prototype && !importing ? sort.handle(item.id) : {})}>
              <FramePicture target={target} primary={primary} retain batch={batch}
                onRendered={primary ? (warnings, rendered) => setWarnings({ target: rendered, warnings }) : undefined} />
              <code>{two(position + 1)}</code>
            </div>
          })}
          {!count && <p>Добавьте исходники, чтобы собрать серию.</p>}
        </div>
        <div className="stage-footer">
          <small>{v3 || frame ? `Кадр ${two((v3 ? selectedOutput : index) + 1)} выбран` : 'Кадры не добавлены'}</small>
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
      <h2>Настройки</h2><p className="caption">{templateFor(project.template.id).name}</p>
      <div className="v3-settings">
        {v3 && activeOutput ? <V3SettingsPanel key={v3} id={v3} target={activeOutput} sources={sources} importing={importing}
          choose={chooseSlot} requestSlot={requestSlot} warnings={frameWarnings} /> :
          <LegacySettings key={id} project={project} target={activeOutput} importing={importing}
            prototype={prototype} choose={choose} move={move} warnings={frameWarnings} />}
      </div>
      {frameWarnings.filter(warning => !activeOutput || !frameTextFields(activeOutput).some(field => overflowFor([warning], field)))
        .map(warning => <p role="status" className="alert" key={renderWarningMessage(warning)}>{renderWarningMessage(warning)}</p>)}
      {children}
    </aside>
    {mobile && !prototype && <div className="mobile-editor-footer">
      <button className="primary series-texts-button" disabled={importing || !outputs.length} onClick={onTexts}>Тексты серии</button>
    </div>}
    {comparison && <TemplateSwitch key={comparison.id + comparison.template.id} project={comparison} sources={sources}
      close={() => setComparison(undefined)} confirm={id => {
        const latest = session.getState().snapshot?.project
        if (latest && latest !== comparison) { setComparison(latest); return }
        setComparison(undefined)
        void session.command({ type: 'template', id, base: comparison })
      }} />}
  </main>
}
