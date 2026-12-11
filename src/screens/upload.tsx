import { useState, type ReactNode } from 'react'
import { CabinetIcon } from '../cabinet/visual'
import * as session from '../editor/editor-session'
import { canEditProject, maxFrames, type Project, type Source } from '../model'
import { isSeriesComposition } from '../templates/template-registry'
import { SourcePicture } from '../rendering/pictures'
import { templateFor, two } from '../templates/templates'
import { OrderButtons, RejectedFiles, useSorting, type FrameControls } from '../editor/frame-controls'

export function Upload({ hosted, project, sources, importing, rejected, choose, move, onContinue, children }: FrameControls & {
  project: Project; sources: ReadonlyMap<string, Source>; importing: boolean
  hosted: boolean; rejected: session.Rejected[]; onContinue: () => void; children: ReactNode
}) {
  const [dragging, setDragging] = useState(false)
  const sort = useSorting(move)
  const count = project.frames.length
  const v3 = isSeriesComposition(project.template.id)
  return <main className="shell public-page upload">
    <p className="eyebrow">{templateFor(project.template.id).name}</p>
    <h1>Загрузите скриншоты</h1>
    <div className="page-heading"><p className="lede">Расположите исходники в том порядке, в котором они появятся в серии.</p>
      {(!hosted || count > 0 || importing) && <small className="count-chip" role="status">{importing ? 'Проверяем файлы…' : `Принято ${count} из 10`}</small>}</div>
    <div className={`drop-zone ${!count ? 'empty' : ''} ${dragging ? 'dragging' : ''}`}
      onDragOver={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true) } }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false) }}
      onDrop={event => {
        event.preventDefault()
        setDragging(false)
        void session.importFiles(Array.from(event.dataTransfer.files))
      }}>
      <div className="drop-copy">{hosted ? <CabinetIcon name="upload-tile" /> : <span className="upload-icon" aria-hidden="true">↑</span>}<div>
        <strong>Перетащите файлы сюда</strong><p>{hosted && !count && !v3 ? 'Добавьте от 3 до 10 скриншотов в PNG или JPG' : 'PNG или JPEG · до 12 МБ, 16 Мп и 8192 px по стороне'}</p>
      </div></div>
      <button className={hosted ? 'primary' : undefined} disabled={importing} onClick={() => choose()}>{hosted ? <CabinetIcon name="add" /> : '＋ '}Выбрать файлы</button>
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
          <button disabled={importing} onClick={() => choose({ kind: 'replace', frameId: frame.id })}>Заменить</button>
          <div className="card-actions">
            <OrderButtons frame={frame} index={index} length={count} move={move} disabled={importing} />
            <button className="plain" aria-label={`Удалить кадр ${two(index + 1)}`} disabled={importing} onClick={() => void session.command({ type: 'remove', id: frame.id })}>Удалить</button>
          </div>
        </article>
      })}
    </div>
    <RejectedFiles entries={rejected} choose={choose} />
    <div className="page-heading upload-next">
      <p role="status">{v3 && count < 3 ? 'Назначения исходников и длина серии настраиваются в редакторе.' :
        count < 3 ? hosted ? `Загружено ${count} из 3 необходимых файлов.` : `Для перехода в редактор добавьте ещё ${3 - count}.` :
        count === maxFrames ? 'Достигнут предел серии — 10 кадров.' : 'Перетащите карточки за ручки, чтобы изменить порядок.'}</p>
      <button className="primary" disabled={importing || !canEditProject(project)} onClick={onContinue}>Продолжить{hosted && <CabinetIcon name="arrow-right" />}</button>
    </div>
    <div className="actions">{children}</div>
  </main>
}
