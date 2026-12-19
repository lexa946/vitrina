import { test, expect } from '@playwright/test'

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
