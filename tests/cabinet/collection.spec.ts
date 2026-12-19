import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'

for (const role of ['guest', 'free', 'pro', 'admin']) {
  test(`Каталог серий — ${role}`, async ({ page }) => {
    const account = role === 'guest' ? null : { id: randomUUID(), email: 'test@example.org', isAdmin: role === 'admin', isPro: role === 'pro' }
    await page.route('**/api/v1/**', route => route.fulfill({ json: route.request().url().endsWith('/session')
      ? { account, csrf: randomUUID(), testMode: true } : { projects: [], nextCursor: null } }))
    await page.goto('/templates')
    const catalog = page.locator('.catalog')
    const locked = role === 'free' || role === 'guest'
    await expect(catalog.locator('.template-card')).toHaveCount(12)
    await expect(catalog.locator('.is-locked h2 svg')).toHaveCount(locked ? 9 : 0)
    await expect(catalog.locator(':scope > :nth-child(4)')).toHaveClass('pro-collection')
    for (const width of [1440, 850, 390]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      expect(await catalog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await catalog.locator('.pro-collection').evaluate(el => el.offsetWidth === el.parentElement!.clientWidth)).toBe(true)
    }
    await catalog.getByRole('button', { name: 'Смотреть шаблон' }).nth(3).click()
    await expect(page.getByRole('heading', { name: 'Экран без рамки' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Использовать шаблон' })).toHaveCount(locked ? 0 : 1)
    if (locked) await expect(page.getByRole('link', { name: 'Доступно с PRO' })).toHaveAttribute('href', '/pricing')
  })
}

for (const role of ['free', 'pro', 'admin']) {
  test(`PRO collection — ${role}`, async ({ page }) => {
    const account = { id: randomUUID(), email: 'test@example.org', isAdmin: role === 'admin', isPro: role === 'pro' }
    await page.route('**/api/v1/**', route => route.fulfill({ json: route.request().url().endsWith('/session')
      ? { account, csrf: randomUUID(), testMode: true } : { projects: [], nextCursor: null } }))
    await page.goto('/projects/new')
    const grid = page.locator('.new-project-grid')
    const heading = grid.locator('.pro-collection')
    await expect(heading).toContainText('PRO')
    await expect(grid.locator('input:enabled')).toHaveCount(role === 'free' ? 3 : 12)
    await expect(grid.locator('.is-locked label svg')).toHaveCount(role === 'free' ? 9 : 0)
    for (const width of [1440, 768, 390]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await grid.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await heading.evaluate(el => el.offsetWidth > el.parentElement!.clientWidth * .9)).toBe(true)
    }
    const fourth = grid.locator('.new-project-option').nth(3)
    await fourth.scrollIntoViewIfNeeded()
    await fourth.click({ force: role === 'free' })
    await expect(grid.getByRole('radio').nth(role === 'free' ? 0 : 3)).toBeChecked()
    await grid.getByRole('radio').nth(2).focus()
    await page.keyboard.press('ArrowRight')
    await expect(grid.getByRole('radio').nth(role === 'free' ? 0 : 3)).toBeFocused()

    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/editor#prototype')
    await page.getByRole('button', { name: 'Сменить шаблон' }).click()
    const list = page.locator('.switch-list')
    await expect(list.locator('button + .pro-collection + button')).toHaveAttribute('data-testid', 'switch-frameless')
    await expect(list.locator('button.is-locked:disabled svg')).toHaveCount(role === 'free' ? 9 : 0)
    expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    await page.setViewportSize({ width: 390, height: 800 })
    const firstPro = list.getByTestId('switch-frameless')
    await firstPro.scrollIntoViewIfNeeded()
    await expect(firstPro).toBeInViewport({ ratio: 1 })
    if (role === 'free') await expect(firstPro).toBeDisabled()
    else {
      await firstPro.click()
      await expect(firstPro).toHaveAttribute('aria-pressed', 'true')
    }
  })
}
