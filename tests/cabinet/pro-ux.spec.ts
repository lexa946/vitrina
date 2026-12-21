import { expect, test, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'

const sizes = [[320,800], [390,844], [768,1024], [1280,720], [1440,900], [1920,1080]]

async function inspect(page: Page, name: string) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({width, height})
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].filter(img => img.loading !== 'lazy').map(img => img.decode().catch(() => {})))
    })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    if (process.env.PRO_SCREENSHOTS) await page.screenshot({
      path: process.env.PRO_SCREENSHOTS + '/' + name + '-' + width + '.png', animations: 'disabled', fullPage: true,
    })
  }
}

test('лимит, поиск, заблокированная карточка и подтверждение удаления', async ({page}) => {
  const account = {id: randomUUID(), email:'qa@example.test', isAdmin:false, isPro:false}
  let projects = ['clean','panorama'].map((id,i) => ({
    projectId: randomUUID(), revision:1, frameCount:0, template:{id,version:1}, status:'draft',
    projectName:i ? 'Длинное'.repeat(16) : 'Релиз', locked:!!i, updatedAt:new Date().toISOString(),
  }))
  await page.route('**/api/v1/session', route => route.fulfill({json:{account,csrf:'test'}}))
  await page.route('**/api/v1/projects**', route => {
    if (route.request().method() === 'DELETE') {
      projects = projects.filter(p => !route.request().url().endsWith(p.projectId))
      return route.fulfill({json:{state:'deleted'}})
    }
    return route.fulfill({json:{projects,atLimit:projects.some(p => !p.locked)}})
  })
  await page.goto('/projects')
  const pricing = page.getByRole('link',{name:'Посмотреть тарифы'})
  await expect(pricing).toHaveAttribute('href','/pricing?from=limit')
  await inspect(page,'limit')
  await page.getByRole('searchbox').fill('нет совпадений')
  await expect(pricing).toBeVisible()
  await page.getByRole('searchbox').fill('')
  await page.getByRole('button',{name:/^Длинное/}).press('Enter')
  await expect(page.getByRole('dialog')).toContainText('Проект сохранён')
  await inspect(page,'locked')
  await page.keyboard.press('Escape')
  for (const name of ['Длинное','Релиз']) {
    await page.locator('summary[aria-label*="' + name + '"]').click()
    await page.locator('.project-action-delete:visible').click()
    await expect(page.getByRole('dialog')).toContainText('Удалить')
    await page.getByRole('dialog').getByRole('button',{name:'Удалить',exact:true}).click()
    await expect(page.locator('article').filter({hasText:name})).toHaveCount(0)
  }
  await expect(page.getByRole('button',{name:'Новый проект',exact:true})).toBeVisible()
})

test('платный шаблон доступен после подтверждения, без автоматического создания', async ({page}) => {
  const account = {id:randomUUID(),email:'qa@example.test',isAdmin:false,isPro:false}
  let writes = 0
  await page.route('**/api/v1/session', route => route.fulfill({json:{account,csrf:'test'}}))
  await page.route('**/api/v1/projects', route => {
    if (route.request().method() === 'POST') writes++
    return route.fulfill({json:{projects:[],atLimit:false}})
  })
  await page.route('**/api/v1/account', route => route.fulfill({json:{projects:0}}))
  await page.route('**/api/v1/billing', route => route.fulfill({json:{enabled:true,rows:[],auto:false}}))
  await page.goto('/templates/panorama')
  await page.locator('.template-pro-link').click()
  await expect(page.locator('.pro-choice')).toContainText('доступен с PRO')
  await inspect(page,'pricing')
  await page.goto('/account?payment=return')
  await expect(page.locator('.pro-choice a').first()).toHaveAttribute('href','/templates/panorama')
  account.isPro = true
  await page.reload()
  await expect(page.locator('.pro-choice')).toContainText('PRO подключён')
  await inspect(page,'success')
  await page.reload()
  await page.locator('.pro-choice .primary').click()
  await expect(page.locator('input[value="panorama"]')).toBeChecked()
  expect(writes).toBe(0)
})

test('гость входит с выбранным шаблоном, отменяет и повторяет тестовую оплату', async ({page}) => {
  let paid = false
  let attempts = 0
  let pending = 0
  await page.route('**/api/v1/session', async route => {
    const response = await route.fetch()
    const session = await response.json()
    if (session.account && paid) session.account.isPro = true
    await route.fulfill({response, json:session})
  })
  await page.route('**/api/v1/billing', route => {
    if (route.request().method() === 'POST') {
      attempts++
      return route.fulfill({json:{status:'pending'}})
    }
    if (attempts === 2 && ++pending > 1) paid = true
    const status = paid ? 'succeeded' : attempts === 1 ? 'canceled' : 'pending'
    const rows = attempts ? [{id:'test', created_at:new Date().toISOString(), status, refunded:'0.00', recurring:false, consent:false}] : []
    return route.fulfill({json:{enabled:true,auto:false,rows}})
  })
  await page.goto('/templates/panorama')
  await page.locator('.template-pro-link').click()
  const connect = page.getByRole('button',{name:'Подключить PRO',exact:true})
  await connect.click()
  await page.getByLabel('Email',{exact:true}).fill('pro-' + randomUUID() + '@example.test')
  await page.getByRole('button',{name:'Получить код'}).click()
  const code = page.getByLabel('ТЕСТОВЫЙ код')
  await expect(code).toHaveText(/^\d{6}$/)
  await page.getByLabel('Одноразовый код').fill((await code.innerText()).trim())
  const pay = page.getByRole('button',{name:'Оплатить 490 ₽'})
  await expect(pay).toBeVisible({timeout:15000})
  await pay.click()
  await expect(page.getByText(/490 ₽ · Отменён/)).toBeVisible()
  await expect(page.locator('.pro-choice .primary')).toHaveCount(0)
  await page.locator('.pro-choice a[href="/pricing"]').click()
  await connect.click()
  await expect(pay).toBeVisible({timeout:15000})
  await pay.click()
  await expect(page.getByText(/Ждём подтверждения/)).toBeVisible()
  await expect(page.locator('.pro-choice .primary')).toHaveCount(0)
  await expect(page.locator('.pro-choice .primary')).toBeVisible({timeout:15000})
  await page.locator('.pro-choice .primary').click()
  await expect(page.locator('input[value="panorama"]')).toBeChecked()
})

test('срочный PRO показывает бесплатный проект или возможность создать новый', async ({page}) => {
  const account = {id:randomUUID(),email:'qa@example.test',isAdmin:false,isPro:true,
    proExpiresAt:new Date(Date.now() + 86400000).toISOString() as string | null}
  const projects = [
    {template:{id:'panorama'},projectName:'Платный'},
    {template:{id:'clean'},projectName:'Новый релиз'},
    {template:{id:'detail'},projectName:'Старый релиз'},
  ]
  await page.route('**/api/v1/session', route => route.fulfill({json:{account,csrf:'test'}}))
  await page.route('**/api/v1/account', route => route.fulfill({json:{projects:projects.length}}))
  await page.route('**/api/v1/projects', route => route.fulfill({json:{projects,atLimit:false}}))
  await page.route('**/api/v1/billing', route => route.fulfill({json:{enabled:true,rows:[],auto:false}}))
  await page.goto('/account')
  const billing = page.locator('#subscription')
  await expect(billing).toContainText('«Новый релиз»')
  await inspect(page,'account')
  projects.splice(1)
  await page.reload()
  await expect(billing).toContainText('Вы сможете создать новый бесплатный проект')
  account.proExpiresAt = null
  await page.reload()
  await expect(billing).toContainText('бессрочно')
  await expect(billing).not.toContainText('После окончания PRO')
})

test('при смене аккаунта после оплаты выбор не переносится и не восстанавливается', async ({page}) => {
  const first = randomUUID()
  const account = {id:first,email:'qa@example.test',isAdmin:false,isPro:false}
  await page.route('**/api/v1/session', route => route.fulfill({json:{account,csrf:'test'}}))
  await page.route('**/api/v1/account', route => route.fulfill({json:{projects:0}}))
  await page.route('**/api/v1/projects', route => route.fulfill({json:{projects:[],atLimit:false}}))
  await page.route('**/api/v1/billing', route => route.fulfill({json:{enabled:true,rows:[],auto:false}}))
  await page.goto('/templates/panorama')
  await expect(page.locator('.account-menu')).toBeVisible()
  await page.locator('.template-pro-link').click()
  await expect(page.locator('.pro-choice')).toBeVisible()
  account.id = randomUUID()
  account.isPro = true
  await page.goto('/account?payment=return')
  await expect(page.locator('#subscription')).toContainText('бессрочно')
  await expect(page.locator('.pro-choice')).toHaveCount(0)
  account.id = first
  await page.reload()
  await expect(page.locator('#subscription')).toContainText('бессрочно')
  await expect(page.locator('.pro-choice')).toHaveCount(0)
})

test('тарифы из черновика открываются отдельно и смена шаблона сохраняет исходник', async ({page,context}) => {
  const account = {id:randomUUID(),email:'qa@example.test',isAdmin:false,isPro:true}
  let paid = false
  await context.route('**/api/v1/session', route => route.fulfill({json:{account:paid ? account : null, csrf:'test'}}))
  await context.route('**/api/v1/projects', route => route.fulfill({json:{projects:[],atLimit:false}}))
  await context.route('**/api/v1/account', route => route.fulfill({json:{projects:0}}))
  await context.route('**/api/v1/billing', route => route.fulfill({json:{enabled:true,rows:[],auto:false}}))
  await page.goto('/templates/clean')
  const use = page.getByRole('button',{name:'Использовать шаблон'})
  await use.click()
  await page.locator('input[type=file]').setInputFiles('assets/punkt-screens/01-today.png')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.getByRole('button',{name:'Назад',exact:true}).click()
  await page.getByRole('article').filter({hasText:'Амфитеатр'}).getByRole('button').click()
  const opened = page.waitForEvent('popup')
  await page.locator('.template-pro-link').click()
  const pricing = await opened
  await expect(pricing.locator('.pro-choice')).toContainText('доступен с PRO')
  paid = true
  await pricing.goto('/account?payment=return')
  await expect(pricing.locator('.pro-choice')).toContainText('Вернитесь во вкладку редактора')
  await pricing.close()
  await page.bringToFront()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(use).toBeVisible()
  await use.click()
  await expect(page.locator('.upload .eyebrow')).toHaveText('Амфитеатр')
  await expect(page.locator('.filename')).toHaveText('01-today.png')
})
