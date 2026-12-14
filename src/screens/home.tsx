import punktIcon from '../../assets/brand/punkt-icon.png'
import { demoLabels } from '../templates/demo'
import { DemoFrames } from '../templates/demo-frames'
import { demoScreens } from '../templates/templates'

export function Home({ disabled, canRestore, start, tryDemo, restore, removeDraft }: {
  disabled: boolean
  canRestore: boolean
  start: () => void
  tryDemo: () => void
  restore: () => void
  removeDraft: () => void
}) {
  return <main className="home shell">
    <div className="home-copy">
      <p className="eyebrow">Для Android-приложений</p>
      <h1>Скриншоты<br />для RuStore</h1>
      <p className="lede">Оформите экраны приложения в единую серию и скачайте её для карточки в магазине.</p>
      <div className="actions">
        <button className="primary" disabled={disabled} onClick={canRestore ? restore : start}>
          {canRestore ? 'Продолжить черновик' : 'Создать серию'}
        </button>
        <button onClick={tryDemo}>Попробовать на примере</button>
      </div>
      {canRestore && <button className="plain delete-draft" disabled={disabled} onClick={removeDraft}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7" />
        </svg>
        Удалить черновик
      </button>}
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
        <DemoFrames />
      </div>
      <div className="board-heading"><small>1080 × 1920 px</small><small>PNG / JPG</small></div>
    </section>
  </main>
}
