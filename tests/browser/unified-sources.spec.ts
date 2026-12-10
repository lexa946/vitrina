import path from 'node:path'
import { mkdir } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

const pictures = ['01-today', '02-calendar', '03-projects']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))

test('замена и подгонка исходника применяются вместе и отменяются одним действием', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.getByLabel('Скриншоты для примерки').setInputFiles(pictures)
  await page.locator('.template-card:has(.template-art.offset)')
    .getByRole('button', { name: 'Открыть в редакторе' }).click()

  const rows = page.locator('.source-list .source-row')
  await expect(rows).toHaveCount(3)
  await expect(page.locator('.settings-panel').getByText('Исходники')).toHaveCount(0)
  const evidence = path.resolve('acceptance/unified-sources')
  await mkdir(evidence, { recursive: true })
  await expect.poll(() => page.locator('.editor-strip canvas').evaluateAll(nodes =>
    nodes.filter(node => (node as HTMLCanvasElement).width > 300).length)).toBeGreaterThan(0)
  await page.screenshot({ path: path.join(evidence, 'editor-wide.png'), fullPage: true })
  await rows.first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await dialog.getByLabel('Заменить файл').setInputFiles(pictures[1])
  await expect(dialog.getByText(/прежняя подгонка сбросится/)).toBeVisible()
  const sourceWidth = await dialog.locator('.fit-source').evaluate(node => node.getBoundingClientRect().width)
  const frameWidth = await dialog.locator('.fit-result').evaluate(node => node.getBoundingClientRect().width)
  expect(Math.abs(sourceWidth - frameWidth)).toBeLessThan(2)
  await page.screenshot({ path: path.join(evidence, 'dialog-replace.png') })
  await dialog.getByRole('button', { name: 'Отмена' }).click()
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
  await page.screenshot({ path: path.join(evidence, 'editor-mobile.png'), fullPage: true })
})

test('предупреждение о пустом назначении ведёт к выбору файла', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.getByLabel('Скриншоты для примерки').setInputFiles(pictures)
  await page.locator('.template-card:has(.template-art.panorama)')
    .getByRole('button', { name: 'Открыть в редакторе' }).click()
  await page.getByLabel('Кадров в серии').selectOption('5')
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
