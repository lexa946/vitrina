import { test, expect } from '@playwright/test'

test('payment controls are confined to expandable orders', async ({page})=>{
  let live=false
  const account={id:crypto.randomUUID(),email:'admin@example.org',isAdmin:true}
  const order={id:crypto.randomUUID(),provider_id:'qa-provider-1',email:'customer@example.org',
    status:'succeeded',created_at:new Date().toISOString(),refunded:'0.00',receipt_sent:false,
    ended:false,quote:{used:100,total:365,unused:35575,cents:35575},refund_pending:false,granted_until:null}
  await page.route('**/admin',async route=>{
    await route.fulfill({response:await route.fetch({url:new URL('/',route.request().url()).href})})
  })
  await page.route('**/api/v1/**',async route=>{
    const request=route.request()
    const path=new URL(request.url()).pathname
    if(path.endsWith('/session'))return route.fulfill({json:{account,csrf:'test',testMode:true}})
    if(path.endsWith('/admin/billing'))return route.fulfill({json:{enabled:true,mode:live?'live':'test',checkoutEnabled:!live,active:'1',registrations:1,buyers:1,rows:[order]}})
    if(path.endsWith('/billing/sync')&&request.method()==='POST'){
      expect(request.postDataJSON()).toEqual({id:order.id,mode:'test'})
      return route.fulfill({json:{ok:true}})
    }
    if(path.endsWith('/billing/refund')){
      expect(request.postDataJSON()).toEqual({id:order.id,previous:0,cents:10000,terminate:false,reason:'Компенсация',mode:'test'})
      order.refunded='100.00'
      return route.fulfill({json:{ok:true}})
    }
    return route.fulfill({json:{projects:[]}})
  })
  await page.goto('/admin')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await expect(button('Платежи')).toBeVisible()
  await expect(page.locator('.pay-list')).toHaveCount(0)
  await button('Платежи').click()
  await expect(button(order.email)).toBeVisible()
  await expect(button('Вернуть деньги')).toHaveCount(0)
  await page.getByLabel('Поиск заказов').fill('qa-provider')
  await button(order.email).click()
  await expect(button('Отметить тестовый чек')).toBeVisible()
  await button('Проверить в ЮKassa').click()
  await expect(page.getByText('Заказ проверен в ЮKassa.')).toBeVisible()
  await expect(page.locator('.pay-expanded td')).toHaveCSS('text-align','left')
  await page.setViewportSize({width:1920,height:1080})
  const width=(selector:string)=>page.locator(selector).evaluate(el=>el.getBoundingClientRect().width)
  expect(await width('.payments')).toBeGreaterThan(1160)
  await expect(page.locator('.pay-card')).toHaveCSS('border-bottom-style','solid')
  await expect(page.locator('.pay-expanded td')).toHaveCSS('padding-bottom','12px')
  expect(await width('.pay-card')).toBeCloseTo(await width('.pay-row')-24,0)
  await button('Досрочно прекратить PRO').click()
  const dialog=page.getByRole('dialog')
  await expect(dialog).toContainText('100 из 365')
  await expect(dialog).toContainText('355,75')
  await page.setViewportSize({width:320,height:680})
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await button('Вернуть деньги').click()
  await expect(page.getByLabel('Сумма возврата, ₽')).toHaveValue('')
  await button('Вся сумма').click()
  await expect(dialog).toContainText('Полный возврат отменит')
  await page.getByLabel('Сумма возврата, ₽').fill('491')
  await expect(button('Подтвердить возврат')).toBeDisabled()
  await page.getByLabel('Сумма возврата, ₽').fill('100')
  const confirm=button('Вернуть 100 ₽')
  await expect(confirm).toBeDisabled()
  await page.getByLabel('Причина возврата').fill('Компенсация')
  await confirm.click()
  await expect(page.locator('.pay-row')).toContainText('Частичный возврат')
  await page.setViewportSize({width:320,height:780})
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  await button('Статистика').click()
  await expect(page.locator('.pay-list')).toHaveCount(0)
  live=true
  await button('Платежи').click()
  await expect(page.getByText('Боевой магазин',{exact:true})).toBeVisible()
  await expect(page.getByText(/Приём новых платежей приостановлен/)).toBeVisible()
  await button(order.email).click()
  await expect(button('Отметить тестовый чек')).toHaveCount(0)
  await button('Вернуть деньги').click()
  await expect(dialog).toContainText('Реальные деньги')
  await button('Отмена').click()
})

test('admin shares the cabinet header, menu and responsive layout', async ({ page }) => {
  const account = { id: crypto.randomUUID(), email: 'admin@example.org', isAdmin: true }
  await page.route('**/api/v1/session', route => route.fulfill({ json: { account, csrf: 'sample', testMode: true } }))
  await page.route('**/api/v1/account', route => route.fulfill({ json: { projects: 0 } }))
  await page.route('**/api/v1/projects*', route => route.fulfill({ json: { projects: [] } }))
  await page.route('**/api/v1/analytics/**', route => route.fulfill({ status: 204 }))
  // The server access check is covered in the PostgreSQL integration test.
  await page.route('**/admin', async route => {
    const response = await route.fetch({ url: new URL('/', route.request().url()).href })
    await route.fulfill({ response })
  })
  await page.route('**/api/v1/admin/overview?*', route => route.fulfill({ json: {
    days: Number(new URL(route.request().url()).searchParams.get('days')), enabled: true,
    visitors: 100, started: 42, created: 40, downloaded: 24, ready: 28, edited: 35, previewed: 31,
    seconds: 123, median: 80, registrations: 12, active: 14, projects: 32, returns: 7, live: 82,
    bytes: 19000000, interest: 2, events: { pricing: { users: 10, hits: 15 } },
    templates: { clean: 16, offset: 12, detail: 12 }, funnel: { home: 90, catalog: 72, chosen: 44, imports: 32 },
  } }))
  await page.goto('/admin')
  await expect(page.getByText('Воронка с главной')).toBeVisible()
  await page.getByRole('button', { name: '30 дней' }).click()
  await expect(page).toHaveURL(/admin\?days=30$/)
  await expect(page.getByText('42%', { exact: true })).toBeVisible()
  const user = { id: crypto.randomUUID(), email: 'reader@example.org', isAdmin: false, isPro: false,
    projects: 1, createdAt: new Date().toISOString(), proExpiresAt: null as string | null }
  await page.route('**/api/v1/admin/users?*', route => route.fulfill({ json: { users: [user], total: 1, size: 20 } }))
  await page.route('**/api/v1/admin/subscription', route => {
    const body = route.request().postDataJSON()
    if (body.isPro && user.isPro) {
      expect(body.extendFrom).toBe(user.proExpiresAt)
      expect(body.months).toBe(3)
    } else if (body.isPro) {
      expect(body.days).toBe(7)
      user.proExpiresAt = new Date(Date.now() + 7 * 86400000).toISOString()
    }
    user.isPro = route.request().postDataJSON().isPro
    return route.fulfill({ json: user })
  })
  await page.getByRole('button', { name: 'Пользователи' }).click()
  await page.getByRole('button', { name: 'Назначить PRO' }).click()
  await page.getByLabel('Количество дней').fill('7')
  await page.getByRole('dialog').getByRole('button', { name: 'Назначить PRO' }).click()
  await expect(page.getByText('1 / 10', { exact: true })).toBeVisible()
  const actions = page.locator('.plan-actions button')
  await expect(actions).toHaveCount(2)
  expect(await actions.evaluateAll(([a, b]) => {
    const first = a.getBoundingClientRect()
    const second = b.getBoundingClientRect()
    return first.top === second.top && first.right < second.left
  })).toBe(true)
  await page.getByRole('button', { name: 'Продлить PRO' }).click()
  const modal = page.getByRole('dialog')
  await modal.getByRole('button', { name: '+3 месяца' }).click()
  await expect(modal.locator('.plan-result')).toContainText('После продления')
  await page.setViewportSize({ width: 390, height: 800 })
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await modal.getByRole('button', { name: 'Продлить PRO' }).click()
  await expect(modal).toHaveCount(0)
  await page.getByRole('button', { name: 'Снять PRO' }).click()
  await expect(modal.locator('.revoke-account')).toContainText(user.email)
  await expect(modal.locator('.revoke-storage')).toContainText('Проект сохранится')
  expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.getByRole('button', { name: 'Отмена' }).click()
  expect(user.isPro).toBe(true)
  await page.getByRole('button', { name: 'Снять PRO' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Снять PRO' }).click()
  await expect(page.getByText('1 / 1', { exact: true })).toBeVisible()
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.locator('.account-menu summary').click()
    await expect(page.getByRole('button', { name: 'Админка' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Выйти' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.keyboard.press('Escape')
  }
  await page.locator('.account-menu summary').click()
  await page.getByRole('button', { name: 'Настройки аккаунта' }).click()
  await expect(page).toHaveURL(/\/account$/)
})

test('истечение PRO обновляет открытый каталог', async ({ page }) => {
  const account = { id: crypto.randomUUID(), email: 'reader@example.org', isAdmin: false }
  let end = 0
  await page.route('**/api/v1/**', route => {
    if (!route.request().url().endsWith('/session')) return route.fulfill({ json: { projects: [] } })
    end ||= Date.now() + 2000
    return route.fulfill({ json: { account: { ...account, isPro: Date.now() < end, proExpiresAt: new Date(end).toISOString() }, csrf: 'sample' } })
  })
  await page.goto('/templates')
  await expect(page.locator('.pro-collection')).toContainText('Коллекция')
  await expect(page.locator('.catalog .is-locked')).toHaveCount(9)
})

test('финансы показывают результаты сверки и журнал повторов',async({page})=>{
  const account={id:crypto.randomUUID(),email:'admin@example.org',isAdmin:true}
  let runs=0
  await page.route('**/admin',async route=>{
    await route.fulfill({response:await route.fetch({url:new URL('/',route.request().url()).href})})
  })
  await page.route('**/api/v1/**',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path.endsWith('/session'))return route.fulfill({json:{account,csrf:'test',testMode:true}})
    if(path.endsWith('/billing/sync')){
      if(req.method()==='POST'){
        expect(req.postDataJSON()).toEqual({mode:'test'})
        runs++
        return route.fulfill({json:{ok:true}})
      }
      const now=new Date().toISOString()
      return route.fulfill({json:{mode:'test',enabled:true,successful_at:runs?now:null,finished_at:runs?now:null,
        payments:7,refunds:7,total:1,found:1,errors:0,review:0,pending:0,rows:[{id:'1',event:'refund.succeeded',
        updated_at:now,object_id:crypto.randomUUID(),payment_id:crypto.randomUUID(),deliveries:3,attempts:1,state:'done'}]}})
    }
    return route.fulfill({json:{mode:'test',projects:[],total:0,income:0,returned:0,rows:[]}})
  })
  await page.goto('/admin')
  await page.getByRole('button',{name:'Финансы'}).click()
  await page.getByRole('button',{name:'Синхронизировать'}).click()
  await expect(page.getByText(/Последняя успешная сверка/)).toBeVisible()
  await page.getByRole('button',{name:'Уведомления и сверки'}).click()
  await expect(page.locator('.finance-totals')).toHaveCount(0)
  await expect(page.locator('.sync-row code')).toHaveCount(2)
  await page.getByLabel('Тип события').selectOption('webhook')
  const search=page.waitForRequest(req=>req.url().includes('q=123')&&req.url().includes('event=webhook'))
  await page.getByLabel('Поиск по ID платежа или возврата').fill('123')
  await search
  await expect(page.getByText(/Повторов · 2/)).toBeVisible()
  expect(runs).toBe(1)
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:900})
    expect(await page.locator('.sync-row').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
    expect(await page.locator('.sync-panel').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  }
})

test('ручной чек требует подтверждения суммы и получателя',async({page})=>{
  const account={id:crypto.randomUUID(),email:'admin@example.org',isAdmin:true}
  const link='https://lknpd.nalog.ru/api/v1/receipt/525634569530/testonly01/print'
  const row={id:crypto.randomUUID(),email:'buyer@example.org',cents:49000,state:'issue',revision:null,paid_at:new Date().toISOString(),history:[]}
  await page.route('**/admin',async route=>{
    await route.fulfill({response:await route.fetch({url:new URL('/',route.request().url()).href})})
  })
  await page.route('**/api/v1/**',async route=>{
    const req=route.request()
    const path=new URL(req.url()).pathname
    if(path.endsWith('/session'))return route.fulfill({json:{account,csrf:'test'}})
    if(path.endsWith('/billing/receipts')){
      if(req.method()==='POST'){
        expect(req.postDataJSON()).toEqual({id:row.id,revision:null,cents:49000,mode:'live',action:'issue',url:link})
        row.state='sent'
        return route.fulfill({json:{ok:true}})
      }
      return route.fulfill({json:{live:true,rows:[row]}})
    }
    return route.fulfill({json:{mode:'live',projects:[],total:0,income:0,returned:0,rows:[]}})
  })
  await page.goto('/admin')
  await page.getByRole('button',{name:'Финансы'}).click()
  await page.getByRole('button',{name:'Чеки',exact:true}).click()
  await page.getByRole('button',{name:'Управление чеком'}).click()
  await page.getByLabel('Ссылка на чек').fill(link)
  await page.setViewportSize({width:360,height:800})
  expect(await page.locator('.receipt-item').evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true)
  await page.getByRole('checkbox').check()
  await page.getByRole('button',{name:'Сохранить и отправить чек'}).click()
  await expect(page.locator('.receipt-item .sync-badge')).toHaveText('Отправлен')
})
