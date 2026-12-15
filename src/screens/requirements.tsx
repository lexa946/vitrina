import { useState } from 'react'
import example from '../../assets/brand/home-01.png'
import { exportSize, inputLimits, outputLimit } from '../rendering/images'
import { minFrames, maxFrames } from '../project-invariants'
import './requirements.css'

const checks = [
  'На кадрах видны реальные функции приложения, а не только заставка или вход.',
  'Все кадры одной ориентации. Важные детали не обрезаны.',
  'Текст на русском или английском языке хорошо читается.',
  'В кадре нет системных панелей Android и интерфейсов других приложений.',
  'Нет рекламы сторонних сервисов, обманчивых обещаний и недоступных функций.',
  'ZIP-архив распакован. Каждый файл в PNG или JPG весит не больше 3 МБ.',
]

export function Requirements() {
  const [done, setDone] = useState<number[]>([])
  return <main className="requirements">
    <h1>Требования к скриншотам</h1>
    <section className="req-hero">
      <div>
        <h2>Готовая серия из СкринПака</h2>
        <dl>
          <div><dt>Размер кадра</dt><dd>{exportSize.width} × {exportSize.height} px</dd></div>
          <div><dt>Вес файла</dt><dd>До {outputLimit / 1e6} МБ</dd></div>
          <div><dt>Формат</dt><dd>PNG или JPG</dd></div>
          <div><dt>Кадров в серии</dt><dd>От {minFrames} до {maxFrames}</dd></div>
        </dl>
      </div>
      <figure aria-hidden="true"><img src={example} alt=""/><span>9:16</span></figure>
    </section>
    <div className="req-pair">
      <section>
        <h2>Загрузка в СкринПак</h2>
        <p>Загрузите PNG или JPEG до <b>{inputLimits.bytes / 1e6} МБ</b>. В каждом изображении должно быть не больше {inputLimits.pixels / 1e6} Мп, а по длинной стороне — до {inputLimits.side} px.</p>
        <p>Используйте оригиналы с устройства. После пересылки через мессенджер мелкий текст может стать нечётким.</p>
      </section>
      <section>
        <h2>Публикация в RuStore</h2>
        <p>Для телефонов RuStore принимает PNG и JPG до <b>3 МБ</b>. Максимальное разрешение — <b>2160 × 3840 px</b>.</p>
        <p>Выберите одну ориентацию для всей серии. Для планшетов и ТВ нужны горизонтальные кадры. Вертикальный экспорт СкринПака подходит для телефонов.</p>
      </section>
    </div>
    <section className="req-check">
      <div><h2>Проверка перед публикацией</h2><strong role="status">Отмечено {done.length} из {checks.length}</strong></div>
      {checks.map((check, index) => <label key={check}>
        <input type="checkbox" checked={done.includes(index)} onChange={event => {
          const checked = event.target.checked
          setDone(previous => checked ? [...previous, index] : previous.filter(id => id !== index))
        }}/>
        {check}
      </label>)}
      <button disabled={!done.length} onClick={() => setDone([])}>Сбросить отметки</button>
    </section>
    <div className="req-links">
      <a href="https://www.rustore.ru/help/developers/publishing-and-verifying-apps/requirement-apps" target="_blank" rel="noopener noreferrer">Официальные требования RuStore ↗</a>
      <a href="/help">Центр помощи →</a>
    </div>
  </main>
}
