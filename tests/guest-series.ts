import type { Page } from '@playwright/test'

export async function startGuestSeries(page: Page) {
  await page.getByRole('button', { name: 'Создать серию', exact: true }).click()
  await page.getByRole('article').filter({ hasText: 'Чистый фокус' }).getByRole('button').click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByRole('heading', { name: 'Загрузите скриншоты' }).or(page.locator('.notice')).first().waitFor()
}
