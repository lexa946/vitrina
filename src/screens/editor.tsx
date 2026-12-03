import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CabinetIcon } from '../cabinet/visual'
import { overrideGradient } from '../color'
import { CropDialog } from '../crop-dialog'
import { FitDialog, TemplateSwitch } from '../editor-dialogs'
import * as session from '../editor-session'
import { maxFrames, type Frame, type Project, type Source } from '../model'
import { FramePicture, SourcePicture } from '../pictures'
import { editorV2Write, gradientStops, templateFor, two } from '../templates'
import { OrderButtons, useSorting, type FrameControls } from './frame-controls'

export function Editor({ project, sources, frame, select, importing, prototype, choose, move, undo, redo, projectName, onRename, onUpload, children }: FrameControls & {
  project: Project; sources: ReadonlyMap<string, Source>; frame?: Frame; select: (id: string) => void
  importing: boolean; prototype: boolean; undo: boolean; redo: boolean; projectName?: string; onUpload?: () => void;
  onRename?: () => void; children: ReactNode
}) {
  const count = project.frames.length
  const index = frame ? project.frames.indexOf(frame) : -1
  const source = frame && sources.get(frame.sourceId)
  const hasCrop = Boolean(frame?.detail && frame.detail.sourceId === source?.id)
  const [cropOpen, setCropOpen] = useState(false)
  const [fitOpen, setFitOpen] = useState(false)
  const [comparison, setComparison] = useState<Project>()
  const [zoom, setZoom] = useState(0)
  const strip = useRef<HTMLDivElement>(null)
  const [warnings, setWarnings] = useState<{ id: string; messages: string[] }>()
  const sort = useSorting(move)
  const first = project.series.gradientOverride?.first ?? gradientStops(project.template.id).first
  const textColor = project.series.textColor
  const [hex, setHex] = useState(first)
  useEffect(() => setHex(first), [first])
  useEffect(() => {
    strip.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [frame?.id])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (prototype || cropOpen || fitOpen || comparison || (!event.ctrlKey && !event.metaKey) ||
        (event.target instanceof HTMLElement && event.target.matches('input, textarea, [contenteditable]'))) return
      if (event.key.toLowerCase() === 'z' || event.key.toLowerCase() === 'y') {
        event.preventDefault()
        void session.stepHistory(event.shiftKey || event.key.toLowerCase() === 'y' ? 'future' : 'past')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [prototype, cropOpen, fitOpen, comparison])
  const applyColor = (color: string, grouped = false) => {
    if (/^#[0-9a-f]{6}$/i.test(color)) void session.command({
      type: 'gradient', value: overrideGradient(project.template.id, color.toUpperCase()),
    }, grouped ? 'color' : undefined)
  }
  return <main className={`editor ${onUpload ? 'cabinet-editor' : ''}`}>
    <aside className="sources-panel">
      <h2>Исходники</h2><p className="caption">{onUpload ? `Загружено скриншотов: ${count}` : `Загружено · ${count} из 10`}</p>
      <div className="source-list">
        {project.frames.map((item, position) => {
          const source = sources.get(item.sourceId)
          return source && <button className={`source-row ${frame?.id === item.id ? 'chosen' : ''}`} key={item.id} onClick={() => select(item.id)}>
            <SourcePicture source={source} />{onUpload ? <span className="cabinet-source-text">
              <strong title={source.name}>{source.name.replace(/\.[^.]+$/, '')}</strong><code title={source.name}>{source.name}</code>
            </span> : <strong title={source.name}>{source.name}</strong>}<code>{two(position + 1)}</code>
          </button>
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
        <small>{templateFor(project.template.id).name} · {count} кадров</small></div>
        {!prototype && <div className="actions">
          <button className="icon-btn" aria-label="Отменить действие" disabled={importing || !undo} onClick={() => void session.stepHistory('past')}>↶</button>
          <button className="icon-btn" aria-label="Повторить действие" disabled={importing || !redo} onClick={() => void session.stepHistory('future')}>↷</button>
          {editorV2Write && <button className="primary" disabled={importing} onClick={() => setComparison(project)}>Сменить шаблон</button>}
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
              <FramePicture target={{ project, frame: item, source, index: position }} primary={primary} retain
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
          {editorV2Write && source && <>
            <button disabled={importing} onClick={() => setFitOpen(true)}>{frame.fit ? 'Изменить подгонку' : 'Подогнать скриншот'}</button>
            {frame.fit && <button className="plain" disabled={importing} onClick={() => void session.command({
              type: 'fit', id: frame.id, source, template: project.template.id, value: null,
            })}>Вернуть оригинал</button>}
            {fitOpen && <FitDialog key={frame.id + source.id} project={project} frame={frame} source={source}
              close={() => setFitOpen(false)} confirm={value => {
                setFitOpen(false)
                void session.command({ type: 'fit', id: frame.id, source, template: project.template.id, value })
              }} />}
          </>}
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
        <div className="color-controls">
          <input id="hex" className="hex" value={hex} maxLength={7} readOnly={prototype} disabled={importing}
            onBlur={() => { setHex(first); void session.save() }} onChange={event => {
              setHex(event.target.value)
              applyColor(event.target.value, true)
            }} />
          <input className="color-sample" type="color" aria-label="Палитра цвета серии" value={first}
            disabled={prototype || importing} onBlur={() => void session.save()}
            onChange={event => applyColor(event.target.value, true)} />
        </div>
        {!prototype && <button className="plain" disabled={!project.series.gradientOverride || importing}
          onClick={() => void session.command({ type: 'gradient', value: null })}>Сбросить цвет</button>}
        <label htmlFor="text-color">Цвет текста</label>
        <div className="color-controls">
          <input className="color-sample" id="text-color" type="color" value={textColor ?? templateFor(project.template.id).title.color}
            disabled={prototype || importing} onBlur={() => void session.save()}
            onChange={event => void session.command({ type: 'textColor', value: event.target.value.toUpperCase() }, 'textColor')} />
          <small>{textColor ?? 'Автоматически'}</small>
          {textColor && <button className="plain" disabled={prototype || importing}
            onClick={() => void session.command({ type: 'textColor', value: null })}>Авто</button>}
        </div>
      </section>
      {warnings?.id === frame?.id && warnings?.messages.map(message => <p role="status" className="alert" key={message}>{message}</p>)}
      {children}
    </aside>
    {comparison && <TemplateSwitch key={comparison.id + comparison.template.id} project={comparison} sources={sources}
      close={() => setComparison(undefined)} confirm={id => {
        const latest = session.getState().snapshot?.project
        if (latest && latest !== comparison) { setComparison(latest); return }
        setComparison(undefined)
        void session.command({ type: 'template', id, base: comparison })
      }} />}
  </main>
}
