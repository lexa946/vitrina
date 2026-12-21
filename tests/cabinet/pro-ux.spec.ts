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
