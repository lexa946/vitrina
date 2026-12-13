import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'

for (const template of ['offset', 'panorama']) {
  test(`подсказка имени исходника появляется с задержкой · ${template}`, async ({ page }) => {
    const file = path.resolve('assets/punkt-screens/01-today.png')
    const name = `Очень-длинное-имя-скриншота-для-проверки-обрезки-${template}.png`
    await page.goto('/')
    await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
    await page.locator(`.template-card:has(.template-art.${template})`).getByRole('button', { name: 'Смотреть шаблон' }).click()
    await page.getByRole('button', { name: 'Использовать шаблон' }).click()
    await page.getByLabel('Исходные скриншоты').setInputFiles([
      { name: '01.png', mimeType: 'image/png', buffer: await readFile(file) },
      { name: '02.png', mimeType: 'image/png', buffer: await readFile(path.resolve('assets/punkt-screens/02-calendar.png')) },
      { name, mimeType: 'image/png', buffer: await readFile(file) },
    ])
    await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
    const rows = page.locator('.source-list .source-row')
    const hint = page.locator('.source-name-tooltip')
    await expect.poll(() => rows.locator('canvas').evaluateAll(canvases =>
      canvases.filter(canvas => (canvas as HTMLCanvasElement).width !== 300).length)).toBe(3)
    await rows.first().hover()
    await expect(hint).toHaveCount(0)
    // Wait longer than the delay to verify that a label which fits stays quiet.
    await expect.poll(() => rows.first().evaluate(async row => {
      await new Promise(resolve => setTimeout(resolve, 1600))
      return row.querySelector('.source-name-tooltip') !== null
    })).toBe(false)
    await rows.last().hover()
    await expect(hint).toHaveCount(0)
    await expect(hint).toHaveText(name, { timeout: 5000 })
    await rows.first().hover()
    await expect(hint).toHaveCount(0)
  })
}
