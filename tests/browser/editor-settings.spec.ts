import { readFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { isSeriesComposition, templateIds } from '../../src/templates/template-registry'

const files = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))

async function openOffset(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.getByLabel('Скриншоты для примерки').setInputFiles(files)
  await page.locator('.template-card:has(.template-art.offset)')
    .getByRole('button', { name: 'Открыть в редакторе' }).click()
}

async function switchTo(page: Page, id: string) {
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  const dialog = page.getByRole('dialog', { name: 'Сменить шаблон' })
  await dialog.getByLabel('Выбранный шаблон').selectOption(id)
  await dialog.getByRole('button', { name: 'Применить шаблон' }).click()
}

test('единая панель 11 шаблонов показывает возможности текущей композиции', async ({ page }) => {
  test.setTimeout(120_000)
  await openOffset(page)
  const panel = page.locator('.settings-panel')
  const cards = page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')
  await panel.getByLabel('Имя приложения').fill('Пункт')
  await panel.getByLabel('Заголовок кадра').fill('День под\nконтролем')
  await panel.getByLabel('Боковая подпись').fill('Планы')
  await panel.getByLabel('Цвет текста', { exact: true }).fill('#5e320a')
  await switchTo(page, 'frameless')
  await expect(panel.getByLabel('Боковая подпись')).toHaveCount(0)
  await switchTo(page, 'geometry')
  await expect(panel.getByLabel('Имя приложения')).toHaveValue('Пункт')
  await expect(panel.getByLabel('Цвет текста', { exact: true })).toHaveCount(0)
  await switchTo(page, 'offset')
  await expect(panel.getByLabel('Заголовок кадра')).toHaveValue('День под\nконтролем')
  await expect(panel.getByLabel('Боковая подпись')).toHaveValue('Планы')
  await expect(panel.getByLabel('Цвет текста', { exact: true })).toHaveValue('#5E320A')
  await expect(page.locator('.source-row')).toHaveCount(5)

  for (const id of templateIds) {
    await switchTo(page, id)
    await cards.first().click()
    await expect(panel.locator('.v3-settings summary')).toHaveText([/^Кадр\s*01$/, 'Вся серия'])
    const legacy = !isSeriesComposition(id)
    await expect(panel.getByLabel('Цветовая палитра')).toHaveCount(legacy ? 0 : 1)
    await expect(panel.getByLabel('Имя приложения')).toHaveCount(1)
    await expect(panel.getByRole('button', { name: 'Выбрать область увеличения' })).toHaveCount(id === 'detail' ? 1 : 0)
    if (id === 'red-ribbon') {
      await cards.nth(2).click()
      await page.getByRole('tab', { name: 'Назначения' }).click()
      await expect(page.locator('.sources-panel').getByText('Для этого кадра исходник не требуется.')).toBeVisible()
      await expect(panel.getByRole('button', { name: 'Подогнать скриншот' })).toHaveCount(0)
      await page.getByRole('tab', { name: 'Исходники' }).click()
    }
  }

  await switchTo(page, 'panorama')
  await cards.nth(2).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(page.locator('.sources-panel').getByRole('combobox', { name: 'Кадры 03–04' })).toHaveCount(1)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.sources-panel').getByRole('combobox', { name: 'Кадры 03–04' })).toBeVisible()
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await expect(panel.getByLabel('Заголовок кадра')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await expect(page.locator('.header-end').getByRole('button', { name: 'Предпросмотр' })).toBeVisible()
})

test('мобильные настройки, тексты и подгонка переживают перезагрузку и доступны для экспорта', async ({ page }) => {
  await openOffset(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const panel = page.locator('.settings-panel')
  const settings = page.getByRole('button', { name: 'Настройки', exact: true })
  const preview = page.locator('.header-end').getByRole('button', { name: 'Предпросмотр' })
  await settings.click()
  await panel.getByLabel('Заголовок кадра').fill('День под\nконтролем')
  await panel.getByLabel('Цвет текста', { exact: true }).fill('#f0e2ce')
  await page.getByRole('button', { name: 'Кадры', exact: true }).click()
  await page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByRole('slider', { name: 'Масштаб' }).press('End')
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await settings.click()
  await page.getByRole('button', { name: 'Тексты серии' }).click()
  await expect(page.getByRole('article', { name: 'Кадр 01', exact: true }).getByLabel('Заголовок кадра'))
    .toHaveValue('День под\nконтролем')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await settings.click()
  await expect(panel.getByLabel('Заголовок кадра')).toHaveValue('День под\nконтролем')
  await expect(panel.getByLabel('Цвет текста', { exact: true })).toHaveValue('#F0E2CE')
  await page.getByRole('button', { name: 'Кадры', exact: true }).click()
  await page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  await expect(fit.getByRole('slider', { name: 'Масштаб' })).toHaveValue('3')
  await fit.getByRole('button', { name: 'Закрыть' }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await preview.click()
  await expect(page.locator('.phone-slide canvas')).toHaveCount(5)
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  expect(Object.keys(unzipSync(await readFile((await (await download).path())!)))).toEqual([
    '01-frame.jpg', '02-frame.jpg', '03-frame.jpg', '04-frame.jpg', '05-frame.jpg',
  ])
})
