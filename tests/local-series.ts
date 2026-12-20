import { randomUUID } from 'node:crypto'
import { expect, type Page } from '@playwright/test'

// Keep a local draft (including IndexedDB and undo), as when a user signs
// in with PRO in another tab. Only the cabinet HTTP responses are simulated.
export async function openProCatalog(page: Page) {
  const account = { id: randomUUID(), email: 'pro@example.org', isPro: true, isAdmin: false }
  const csrf = randomUUID()
  let signedIn = false
  await page.route('**/api/v1/session', route => route.fulfill({
    json: signedIn ? { account, csrf, testMode: true } : { account: null, testMode: true },
  }))
  await page.route('**/api/v1/projects', route => {
    expect(route.request().method()).toBe('GET')
    return route.fulfill({ json: { projects: [], nextCursor: null } })
  })
  await page.route('**/api/v1/analytics/**', route => route.fulfill({ status: 204 }))
  await page.goto('http://localhost:4175/templates/clean')
  await useTemplate(page)
  await page.getByRole('button', { name: 'Назад', exact: true }).click()
  await expect(page.locator('.catalog .is-locked').first()).toBeVisible()
  signedIn = true
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('.catalog .is-locked')).toHaveCount(0)
}

export async function useTemplate(page: Page) {
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  // The hidden input is already present before the draft is ready to accept files.
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
}

export async function startLocalSeries(page: Page, template: string, plan: 'guest' | 'pro') {
  if (plan === 'pro') await openProCatalog(page)
  else {
    await page.goto('/')
    await page.getByRole('button', { name: 'Создать серию', exact: true }).click()
  }
  await page.locator(`.template-card:has(.template-art.${template})`).getByRole('button', { name: 'Смотреть шаблон' }).click()
  await useTemplate(page)
}
