import type { ReactNode } from 'react'
import punktIcon from '../../assets/brand/punkt-icon.png'
import { demoLabels } from '../templates/demo'
import { DemoFrames } from '../templates/demo-frames'
import { demoScreens } from '../templates/templates'
import type { Source } from '../model'

export function Home({ sources, error, disabled, canRestore, start, catalog, restore }: {
  sources: ReadonlyMap<string, Source>
  error?: ReactNode
  disabled: boolean
  canRestore: boolean
  start: () => void
  catalog: () => void
  restore: () => void
}) {
  return <main className="home shell">
    <div className="home-copy">
      <p className="eyebrow">Для Android-приложений</p>
      <h1>Скриншоты<br />для RuStore</h1>
      <p className="lede">Оформите экраны приложения в единую серию и скачайте её для карточки в магазине.</p>
      <div className="actions">
        <button className="primary" disabled={disabled} onClick={start}>Загрузить скриншоты</button>
        <button onClick={catalog}>Выбрать шаблон</button>
        {canRestore && <button onClick={restore}>Продолжить черновик</button>}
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
        <DemoFrames sources={sources} />
        {error}
      </div>
      <div className="board-heading"><small>1080 × 1920 px</small><small>PNG / JPG</small></div>
    </section>
  </main>
}
