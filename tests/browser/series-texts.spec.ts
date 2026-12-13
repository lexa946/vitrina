import { setSeriesCount } from '../series-count'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'

const fixtures = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))
const row = (page: Page, number: string) => page.getByRole('article', { name: `Кадр ${number}`, exact: true })
const openTexts = (page: Page) => page.getByRole('button', { name: 'Тексты серии', exact: true }).click()

async function openEditorWithFiles(page: Page, template: string, files = fixtures) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.locator(`.template-card:has(.template-art.${template})`).getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles(files)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
}

async function download(page: Page) {
  await page.locator('.header-end').getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await expect(page.locator('.phone-slide')).toHaveCount(8)
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  const files = unzipSync(await readFile((await (await pending).path())!))
  expect(Object.keys(files)).toEqual(Array.from({ length: 8 }, (_, i) => `0${i + 1}-frame.jpg`))
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  return files
}

test('тексты восьми кадров сохраняются, обновляют рендер и попадают в ZIP', async ({ page }) => {
  test.setTimeout(90_000)
  await openEditorWithFiles(page, 'offset', [...fixtures, ...fixtures.slice(0, 3)])
  const original = await download(page)
  await page.getByLabel('Кадры серии').getByRole('option').nth(2).click()
  await openTexts(page)
  await expect(page.getByRole('button', { name: 'К редактированию кадра 03' })).toBeVisible()
  await expect(page.getByRole('article', { name: /^Кадр/ })).toHaveCount(8)
  const canvas = page.getByTestId('series-text-preview').locator('canvas')
  await expect(canvas).toHaveJSProperty('width', 432)
  const previous = await canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL())
  const title = row(page, '03').getByRole('textbox', { name: 'Заголовок кадра', exact: true })
  await title.fill('Пункт')
  await title.fill('Всё по\nпроектам')
  await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => node.toDataURL())).not.toBe(previous)
  const side = row(page, '07').getByRole('textbox', { name: 'Боковая подпись' })
  await side.fill('Задачи под рукой')
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(side).toHaveValue('')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(side).toHaveValue('Задачи под рукой')
  await page.getByRole('button', { name: 'К редактированию кадра 07' }).click()
  await expect(page.getByLabel('Боковая подпись')).toHaveValue('Задачи под рукой')
  await expect(page.getByText('Кадр 07 выбран')).toBeVisible()
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  const revised = await download(page)
  expect(revised['03-frame.jpg']).not.toEqual(original['03-frame.jpg'])
  expect(revised['07-frame.jpg']).not.toEqual(original['07-frame.jpg'])
  expect(revised['02-frame.jpg']).toEqual(original['02-frame.jpg'])
  await openTexts(page)
  await expect(row(page, '03').getByRole('textbox', { name: 'Заголовок кадра', exact: true })).toHaveValue('Всё по\nпроектам')
  await expect(row(page, '07').getByRole('textbox', { name: 'Боковая подпись' })).toHaveValue('Задачи под рукой')
})

test('сводка переполнений переводит фокус к двум полям, включая свёрнутый кадр при 390 px', async ({ page }) => {
  await openEditorWithFiles(page, 'offset')
  await openTexts(page)
  const long = Array.from({ length: 12 }, () => 'Длинная строка').join('\n')
  const title = row(page, '02').getByRole('textbox', { name: 'Заголовок кадра', exact: true })
  const side = row(page, '04').getByRole('textbox', { name: 'Боковая подпись' })
  await title.fill(long)
  await side.fill(long)
  const titleWarning = page.getByRole('button', { name: /Кадр 02 · Заголовок кадра не помещается/ })
  const sideWarning = page.getByRole('button', { name: /Кадр 04 · Боковая подпись не помещается/ })
  await expect(titleWarning).toBeVisible()
  await expect(sideWarning).toBeVisible()
  await titleWarning.focus()
  await page.keyboard.press('Enter')
  await expect(title).toBeFocused()
  await expect(title).toHaveAttribute('aria-invalid', 'true')
  await sideWarning.click()
  await expect(side).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(title).toBeHidden()
  await titleWarning.press('Enter')
  await expect(row(page, '02').getByRole('button', { name: /^Кадр 02/ })).toHaveAttribute('aria-expanded', 'true')
  await expect(title).toBeFocused()
  await expect(title).toBeInViewport()
  await expect(title).toHaveCSS('outline-style', 'solid')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await title.fill('Короткий\nзаголовок')
  await expect(titleWarning).toHaveCount(0)
  await expect(title).not.toHaveAttribute('aria-invalid', 'true')
  await expect(sideWarning).toBeVisible()
  await sideWarning.press('Enter')
  await expect(side).toBeFocused()
  await side.fill('Короткая подпись')
  await expect(page.getByText('✓ Все тексты помещаются')).toBeVisible()
  await expect(page.getByRole('button', { name: 'К редактированию кадра 04' })).toBeVisible()
})

test('Панорама: текст относится к выходному кадру, а кадр без зон остаётся в серии', async ({ page }) => {
  await openEditorWithFiles(page, 'panorama')
  await page.getByLabel('Кадры серии').getByRole('option').nth(2).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(page.getByRole('combobox', { name: 'Кадры 03–04', exact: true })).toBeVisible()
  await openTexts(page)
  await expect(page.getByRole('article', { name: /^Кадр/ })).toHaveCount(4)
  await expect(row(page, '02').getByText('В этом кадре нет текстовых полей')).toBeVisible()
  await expect(row(page, '02').getByRole('textbox')).toHaveCount(0)
  await row(page, '03').getByRole('textbox', { name: 'Заголовок кадра', exact: true }).fill('Левая часть')
  await row(page, '04').getByRole('textbox', { name: 'Подпись кадра', exact: true }).fill('Правая часть')
  await page.getByRole('button', { name: 'К редактированию кадра 04' }).click()
  await expect(page.getByLabel('Подпись кадра')).toHaveValue('Правая часть')
  await page.getByLabel('Кадры серии').getByRole('option').nth(2).click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Левая часть')
})

test('заголовок V3 запрашивает только свою миниатюру и выбранное превью', async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = []
    Object.assign(window, { skrinpakRenderCalls: calls })
    class CountingWorker extends Worker {
      postMessage(message: { task?: string; input?: { target: { index: number }; width: number } }) {
        if (message.task === 'render' && message.input) calls.push(`${message.input.target.index}:${message.input.width}`)
        super.postMessage(message)
      }
    }
    window.Worker = CountingWorker
  })
  await openEditorWithFiles(page, 'geometry')
  await setSeriesCount(page, 8)
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await openTexts(page)
  await expect(page.getByText('✓ Все тексты помещаются')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByTestId('series-text-preview').locator('canvas')).toHaveJSProperty('width', 432)
  await page.evaluate(() => (window as unknown as { skrinpakRenderCalls: string[] }).skrinpakRenderCalls.splice(0))
  const heading = row(page, '03').getByRole('textbox', { name: 'Заголовок кадра', exact: true })
  await heading.fill('План')
  await expect(page.getByText('✓ Все тексты помещаются')).toBeVisible({ timeout: 15_000 })
  expect((await page.evaluate(() => (window as unknown as { skrinpakRenderCalls: string[] }).skrinpakRenderCalls)).sort())
    .toEqual(['2:135', '2:432'])
})
