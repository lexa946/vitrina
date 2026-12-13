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
  await page.locator('.template-card:has(.template-art.offset)').getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles(files)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
}

async function switchTo(page: Page, id: string) {
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  const dialog = page.getByRole('dialog', { name: 'Сменить шаблон' })
  await dialog.getByLabel('Выбранный шаблон').selectOption(id)
  await dialog.getByRole('button', { name: 'Применить шаблон' }).click()
}

test('единая панель шаблонов показывает возможности текущей композиции', async ({ page }) => {
  test.setTimeout(120_000)
  await openOffset(page)
  const panel = page.locator('.settings-panel')
  const cards = page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')
  await panel.getByLabel('Имя приложения').fill('Пункт')
  await panel.getByLabel('Заголовок кадра').fill('День под\nконтролем')
  await panel.getByLabel('Боковая подпись').fill('Планы')
  await expect(panel.getByLabel('Цвет текста', { exact: true })).toBeVisible()
  await expect(panel.locator('.color-choice .color-options')).toHaveCount(0)
  await panel.getByLabel('Цвет текста', { exact: true }).fill('#5e320a')
  await switchTo(page, 'frameless')
  await expect(panel.getByLabel('Боковая подпись')).toHaveCount(0)
  await switchTo(page, 'geometry')
  await expect(panel.getByLabel('Имя приложения')).toHaveValue('Пункт')
  await expect(panel.getByLabel('Цвет текста', { exact: true })).not.toHaveValue('#5e320a')
  await switchTo(page, 'offset')
  await expect(panel.getByLabel('Заголовок кадра')).toHaveValue('День под\nконтролем')
  await expect(panel.getByLabel('Боковая подпись')).toHaveValue('Планы')
  await expect(panel.getByLabel('Цвет текста', { exact: true })).toHaveValue('#5e320a')
  await expect(page.locator('.source-row')).toHaveCount(5)

  for (const id of templateIds) {
    await switchTo(page, id)
    await cards.first().click()
    await expect(panel.locator('.v3-settings summary')).toHaveText([/^Кадр\s*01$/, 'Вся серия'])
    const legacy = !isSeriesComposition(id)
    await expect(panel.getByLabel('Кадров в серии')).toHaveText(legacy ? '5' : '4')
    await expect(panel.getByRole('button', { name: 'Увеличить количество кадров' })).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Уменьшить количество кадров' })).toBeVisible()
    const palette = panel.getByRole('group', { name: 'Цветовая палитра' })
    await expect(palette.getByRole('button')).toHaveCount(legacy ? 7 : 8)
    const custom = palette.getByRole('button', { name: 'Моя палитра' })
    if (id !== 'offset') await expect(custom).toHaveText('+')
    await expect(panel.getByLabel('Начало фона', { exact: true })).toBeVisible()
    await expect(panel.getByLabel('Конец фона', { exact: true })).toBeVisible()
    if (!legacy) await expect(panel.getByRole('button', { name: 'Основная', exact: true })).toHaveAttribute('aria-pressed', 'true')
    await palette.getByRole('button', { name: 'Персиковый' }).click()
    await expect(palette.getByRole('button', { pressed: true })).toHaveCount(1)
    await expect(panel.getByLabel('Конец фона', { exact: true })).toHaveValue('#ffd6ad')
    await expect(panel.getByLabel('Цвет текста', { exact: true })).toHaveValue('#411d25')
    await expect(panel.getByLabel('Второй цвет текста', { exact: true })).toHaveCount(id === 'acid-accent' ? 1 : 0)
    await expect(panel.getByLabel('Номер кадра', { exact: true })).toHaveCount(legacy ? 1 : 0)
    await expect(panel.getByLabel('Линия подписи', { exact: true })).toHaveCount(id === 'offset' ? 1 : 0)
    const inputs = panel.locator('.series-palette input[type=color]')
    const values = () => inputs.evaluateAll(elements => elements.map(element => (element as HTMLInputElement).value))
    const peach = await values()
    for (const input of await inputs.all()) {
      await input.fill('#138dc9')
      await expect(input).toHaveValue('#138dc9')
      await expect(custom).toHaveAttribute('aria-pressed', 'true')
    }
    const edited = await values()
    await expect(panel.getByRole('button', { name: /Сбросить цвет/ })).toHaveCount(0)
    await palette.getByRole('button', { name: 'Персиковый' }).click()
    expect(await values()).toEqual(peach)
    await custom.click()
    expect(await values()).toEqual(edited)
    await palette.getByRole('button', { name: 'Синий' }).click()
    const blue = await values()
    await inputs.first().fill('#123456')
    expect(await values()).toEqual(['#123456', ...blue.slice(1)])
    await palette.getByRole('button', { name: 'Синий' }).click()
    expect(await values()).toEqual(blue)
    await custom.click()
    expect(await values()).toEqual(['#123456', ...blue.slice(1)])
    await palette.getByRole('button', { name: 'Основная' }).click()
    await expect(panel.getByLabel('Имя приложения')).toHaveCount(1)
    await expect(panel.getByRole('button', { name: 'Выбрать область увеличения' })).toHaveCount(id === 'detail' ? 1 : 0)
    if (id === 'red-ribbon') {
      await cards.nth(2).click()
      await page.getByRole('tab', { name: 'Назначения' }).click()
      await expect(page.locator('.sources-panel').getByText('Для этого кадра исходник не требуется.')).toHaveCount(0)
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

test('Кислотный акцент: заголовок второго кадра имеет независимый цвет', async ({ page }) => {
  await openOffset(page)
  await switchTo(page, 'acid-accent')
  const cards = page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')
  await cards.nth(1).click()
  await page.getByLabel('Заголовок кадра', { exact: true }).fill('Планы')
  const secondary = page.getByLabel('Второй цвет текста', { exact: true })
  await secondary.fill('#fa02e9')
  await page.getByLabel('Цвет текста', { exact: true }).fill('#00ccff')
  await page.getByLabel('Начало фона', { exact: true }).fill('#102030')
  await expect(secondary).toHaveValue('#fa02e9')
  await expect.poll(() => page.locator('.editor-frame canvas').nth(1).evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    let matches = 0
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] === 250 && data[index + 1] === 2 && data[index + 2] === 233) matches++
    }
    return matches
  })).toBeGreaterThan(10)
  await page.getByRole('button', { name: 'Альтернативная', exact: true }).click()
  await expect(secondary).not.toHaveValue('#fa02e9')
  await page.getByRole('button', { name: 'Основная', exact: true }).click()
  await expect(secondary).not.toHaveValue('#fa02e9')
  await page.getByRole('button', { name: 'Моя палитра', exact: true }).click()
  await expect(secondary).toHaveValue('#fa02e9')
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
  await expect(panel.getByLabel('Цвет текста', { exact: true })).toHaveValue('#f0e2ce')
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
