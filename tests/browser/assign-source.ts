import type { Page } from '@playwright/test'

export async function assignSource(page: Page, from: number, to: number) {
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await page.locator('.source-assignments select').nth(to).selectOption({ index: from })
  await page.getByRole('tab', { name: 'Исходники' }).click()
}
