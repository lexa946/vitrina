import { expect, test } from '@playwright/test'

test('главная доступна поисковым роботам без JavaScript', async ({ browser, baseURL }) => {
  const page = await browser.newPage({ javaScriptEnabled: false, baseURL })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText('Редактор скриншотов для RuStore')
  await expect(page).toHaveTitle('Редактор скриншотов для RuStore (Рустор) — СкринПак')
  await expect(page.locator('meta[name=description]')).toHaveAttribute('content', /RuStore \(Рустор\)/)
  await expect(page.locator('summary').first()).toContainText('Рустор')
  await expect(page.locator('link[rel=canonical]')).toHaveCount(1)
  await expect(page.locator('meta[name=robots][content*=noindex]')).toHaveCount(0)
  const schema = JSON.parse((await page.locator('#home-schema').textContent())!)
  expect(schema['@graph'].map((node: Record<string, string>) => node['@type'])).toContain('SoftwareApplication')
  await expect(page.locator('.home-cards a')).toHaveCount(3)
  await expect(page.locator('.home-content details')).toHaveCount(6)
  await page.close()
})

test('главная адаптируется к экрану, меняет пример и открывает каталог', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.home-copy .primary')).toBeEnabled()
  for (const width of [1440, 1024, 768, 430, 375, 320]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
  await page.getByRole('button', { name: /Общий фон/ }).click()
  await expect(page.locator('.feature-preview img')).toHaveCount(1)
  await page.locator('summary').first().click()
  await expect(page.locator('details[open] p')).toBeVisible()
  await page.locator('.home-copy .primary').click()
  await expect(page).toHaveURL(/\/templates$/)
  await expect(page.locator('#home-schema')).toHaveCount(0)
})
