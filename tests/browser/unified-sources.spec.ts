import { setSeriesCount } from '../series-count'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const pictures = ['01-today', '02-calendar', '03-projects']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))

test('замена и подгонка исходника применяются вместе и отменяются одним действием', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.locator('.template-card:has(.template-art.offset)').getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles(pictures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()

  const rows = page.locator('.source-list .source-row')
  await expect(rows).toHaveCount(3)
  await expect(page.locator('.settings-panel').getByText('Исходники')).toHaveCount(0)
  await expect.poll(() => page.locator('.editor-strip canvas').evaluateAll(nodes =>
    nodes.filter(node => (node as HTMLCanvasElement).width > 300).length)).toBeGreaterThan(0)
  await rows.first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await dialog.getByLabel('Заменить файл').setInputFiles(pictures[1])
  await expect(dialog.getByText(/прежняя подгонка сбросится/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Закрыть' }).click()
  await expect(rows.first()).toContainText('01-today.png')

  await rows.first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  await dialog.getByLabel('Заменить файл').setInputFiles(pictures[1])
  await dialog.getByRole('button', { name: 'Применить' }).click()
  await expect(rows.first()).toContainText('02-calendar.png')
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(rows.first()).toContainText('01-today.png')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(rows.first()).toContainText('02-calendar.png')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.sources-panel')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('предупреждение о пустом назначении ведёт к выбору файла', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.locator('.template-card:has(.template-art.panorama)').getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles(pictures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await setSeriesCount(page, 5)
  await page.getByRole('tab', { name: 'Назначения' }).click()
  const assignments = page.locator('.sources-panel .source-assignments select')
  await expect(assignments).toHaveCount(4)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await page.getByRole('button', { name: /Назначить исходник для/ }).first().click()
  await expect(page.locator('.sources-panel')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Кадры', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(assignments.last()).toBeFocused()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})
