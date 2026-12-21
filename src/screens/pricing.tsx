import { useContext } from 'react'
import { track } from '../analytics'
import { hasPro } from '../cabinet/contracts'
import { PlanContext } from '../cabinet/plan'

import first from '../../assets/brand/home-01.png'
import second from '../../assets/brand/home-02.png'
import third from '../../assets/brand/home-03.png'
import './pricing.css'

const features = [
  'До 10 кадров в серии',
  'Редактирование текстов',
  'Настройка оформления',
  'Предпросмотр RuStore',
  'Проверка файлов',
  'Разрешение 1080 × 1920',
  'Экспорт PNG/JPG',
  'Повторный экспорт',
  'Коммерческое использование результата'
]

function Comparison() {
  return <div className="sheet"><table aria-label="Сравнение тарифов">
    <thead><tr><th>Возможность</th><th>Бесплатно</th><th>Подписка <em>PRO</em></th></tr></thead>
    <tbody>
    <tr><th>Стоимость</th><td>Бесплатно</td><td><strong>490 ₽</strong></td></tr>
    <tr><th>Срок доступа к платным функциям</th><td>—</td><td>12 месяцев</td></tr>
    <tr><th>Базовые шаблоны</th><td>3</td><td>Все 12</td></tr>
    <tr><th>Облачное хранение</th><td>1 проект</td><td>10 проектов</td></tr>
    <tr><th>Количество кадров в серии</th><td>До 10</td><td>До 10</td></tr>
      {features.slice(1).map(name => <tr key={name}>
        <th>{name}</th>
        <td className="tick" aria-label="Включено">✓</td>
        <td className="tick" aria-label="Включено">✓</td>
      </tr>)}
    </tbody>
  </table></div>
}

export function Pricing({ identityReady, connectPro }: { identityReady: boolean; connectPro: () => void }) {
  const account = useContext(PlanContext)
  const expires = account?.proExpiresAt
  const status = hasPro(account) && <div className="subscription-status" role="status">
    <span aria-hidden="true">✓</span>
    {account?.isAdmin ? 'PRO доступен администратору' : expires
      ? <>PRO действует до <time dateTime={expires}>{new Date(expires).toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' })}</time></>
      : 'PRO действует бессрочно'}
  </div>

  const design = new URLSearchParams(location.search).get('design')
  const variant = design === 'classic' || design === 'compare' ? design : 'hero'
  const art = variant === 'classic' && <div className="art" aria-hidden="true"><i /><i /><i /></div>
  return <main className={'shell pricing ' + variant}>
    <div className={variant === 'hero' ? undefined : 'intro'}>
      <h1>Тарифы</h1>
      {variant !== 'hero' && <p>В PRO больше шаблонов и места для проектов.</p>}
    </div>
    {variant === 'compare' ? <>{status}<Comparison /></> : <>
      <div className="cards">
        <article className="free">
          <h2>Бесплатно</h2>
          <ul><li>3 базовых шаблона</li><li>1 проект в облаке</li></ul>
          {art}
        </article>
        <article className="pro">
          <h2>Подписка <em>PRO</em></h2>
          <div className="price">490 ₽ <small>за 12 месяцев</small></div>
          <ul><li>Все 12 базовых шаблонов</li><li>10 проектов в облаке</li></ul>
          {status || (identityReady && <>
            <button type="button" className="connect" onClick={() => { track('pro'); connectPro() }}>Подключить PRO</button>
            <span id="availability">* Подключая PRO, вы принимаете <a href="/offer">публичную оферту</a> и соглашаетесь с <a href="/offer#refunds">условиями оплаты и возврата</a>.</span>
          </>)}
          {art || <div className="screens" aria-hidden="true">
            <img src={first} alt="" /><img src={third} alt="" /><img src={second} alt="" />
          </div>}
        </article>
      </div>
      <section className="shared">
        <h2>В обоих тарифах</h2>
        <ul>{features.map(name => <li key={name}>{name}</li>)}</ul>
      </section>
    </>}
  </main>
}
