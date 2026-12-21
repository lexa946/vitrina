import { test, expect } from '@playwright/test'
import { startGuestSeries } from '../guest-series'

test('на широком экране подвал выровнен по краям шапки', async ({ page }) => {
  for (const path of ['/', '/pricing', '/templates']) {
    await page.goto(path)
    for (const [width, height] of [[1920, 1080], [2560, 1440]]) {
      await page.setViewportSize({ width, height })
      const bounds = await page.evaluate(() => {
        const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect()
        const header = rect('.topbar')
        const logo = rect('.topbar .brand img')
        const footer = rect('.footer img')
        return {
          top: [logo.left, logo.width, header.right - logo.left],
          bottom: [footer.left, footer.width, rect('.footer-columns').right],
        }
      })
      expect(bounds.bottom).toEqual(bounds.top)
    }
  }
})

test('ссылки шаблонов и история браузера', async ({ page }) => {
  await page.goto('/templates')
  const link = page.locator('a[href="/templates/panorama"]')
  await link.click()
  await expect(page).toHaveURL('/templates/panorama')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Амфитеатр')
  await page.goBack()
  await expect(link).toBeVisible()
  await page.goForward()
  await expect(page.locator('h1')).toHaveText('Амфитеатр')
  await page.goto('/pricing.html?design=1')
  await expect(page).toHaveURL('/pricing?design=1')
  expect((await page.goto('/templates/invalid'))?.status()).toBe(404)
})

test('рабочие адреса гостя и восстановление после перезагрузки', async ({ page }) => {
  await page.goto('/')
  await startGuestSeries(page)
  await expect(page).toHaveURL('/upload')
  await page.reload()
  await expect(page.locator('h1')).toHaveText('Загрузите скриншоты')
  await page.locator('input[type=file]').setInputFiles(['01-today', '02-calendar', '03-projects'].map(id => 'assets/punkt-screens/' + id + '.png'))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page).toHaveURL('/editor')
  await page.getByLabel('Имя приложения').fill('Проверка')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Имя приложения')).toHaveValue('Проверка')
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await expect(page).toHaveURL('/preview')
  await page.goBack()
  await expect(page.getByLabel('Имя приложения')).toHaveValue('Проверка')
})
