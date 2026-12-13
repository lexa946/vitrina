import { expect, type Page } from '@playwright/test'

export async function setSeriesCount(page: Page, target: number) {
  const count = page.getByLabel('Кадров в серии')
  const start = Number(await count.innerText())
  const step = Math.sign(target - start)
  const name = step > 0 ? 'Увеличить количество кадров' : 'Уменьшить количество кадров'
  for (let value = start; value !== target; value += step) {
    await page.getByRole('button', { name }).click()
    await expect(count).toHaveText(String(value + step))
  }
}
