import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'

const files = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))
const evidence = process.env.SKRINPAK_UI_AUDIT_EVIDENCE
const mobile = { width: 390, height: 844 }
const noPageOverflow = async (page: Page) => expect.poll(() => page.evaluate(() =>
  document.documentElement.scrollWidth)).toBe(page.viewportSize()!.width)
const preview = (page: Page) => page.locator('.header-end').getByRole('button', { name: 'Предпросмотр', exact: true }).click()
const palette = (page: Page) => page.getByLabel('Цветовая палитра')
const color = (page: Page) => page.getByLabel('Начало фона', { exact: true })

async function shot(page: Page, name: string) {
  if (!evidence) return
  await expect.poll(() => page.locator('canvas.frame-picture:visible').evaluateAll(canvases => canvases.every(node =>
    (node as HTMLCanvasElement).getContext('2d')?.getImageData(0, 0, 1, 1).data[3] === 255)), { timeout: 20_000 }).toBe(true)
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: path.join(evidence, name + '.png') })
}

async function openEditorWithFiles(page: Page, template: string, inputs: Parameters<ReturnType<Page['getByLabel']>['setInputFiles']>[0] = files) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.locator(`.template-card:has(.template-art.${template})`).getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles(inputs)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Тексты серии', exact: true })).toBeVisible()
}

async function switchTo(page: Page, id: string) {
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  const dialog = page.getByRole('dialog', { name: 'Сменить шаблон' })
  await dialog.getByLabel('Выбранный шаблон').selectOption(id)
  return dialog
}

test('UI-аудит: мобильные вкладки, тексты, подгонка и ZIP', async ({ page }) => {
  await openEditorWithFiles(page, 'panorama', files.slice(0, 3))
  await page.setViewportSize(mobile)
  const frames = page.getByRole('button', { name: 'Кадры', exact: true })
  const settings = page.getByRole('button', { name: 'Настройки', exact: true })
  await expect(frames).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.mobile-editor-picture canvas')).toHaveJSProperty('width', 432, { timeout: 15_000 })
  await noPageOverflow(page)
  await shot(page, '04-mobile-frames')
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await settings.click()
  await expect(page.locator('.mobile-current-frame')).toContainText('Кадр 03')
  await page.getByRole('button', { name: 'Тексты серии', exact: true }).click()
  await expect(page.getByTestId('series-text-preview').locator('canvas')).toHaveJSProperty('width', 432)
  await noPageOverflow(page)
  await shot(page, '04-mobile-texts')
  await page.getByRole('button', { name: 'К редактированию кадра 03' }).click()
  await frames.click()
  await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByRole('slider', { name: 'Масштаб' }).press('End')
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await preview(page)
  await expect(page.locator('.phone-slide canvas')).toHaveCount(4)
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  const archive = unzipSync(await readFile((await (await downloading).path())!))
  expect(Object.keys(archive)).toEqual(['01-frame.png', '02-frame.png', '03-frame.png', '04-frame.png'])
  await noPageOverflow(page)
})
test('UI-аудит: Моя палитра переживает смену шаблона, перезагрузку и отмену', async ({ page }) => {
  await openEditorWithFiles(page, 'red-ribbon')
  await palette(page).getByRole('button', { name: 'Альтернативная' }).click()
  await expect(color(page)).toBeVisible()
  const end = page.getByLabel('Конец фона', { exact: true })
  await expect(end).toBeVisible()
  await end.fill('#91e2c3')
  await expect(end).toHaveValue('#91e2c3')
  await color(page).fill('#17d43b')
  await expect(end).toHaveValue('#91e2c3')
  const custom = palette(page).getByRole('button', { name: 'Моя палитра' })
  await expect(custom).toHaveAttribute('aria-pressed', 'true')
  await palette(page).getByRole('button', { name: 'Основная' }).click()
  await expect(color(page)).not.toHaveValue('#17d43b')
  await palette(page).getByRole('button', { name: 'Альтернативная' }).click()
  await expect(color(page)).toHaveValue('#b93457')
  await custom.click()
  await expect(color(page)).toHaveValue('#17d43b')
  await expect(end).toHaveValue('#91e2c3')
  await color(page).scrollIntoViewIfNeeded()
  await shot(page, '03-manual-colors')
  await page.getByRole('button', { name: 'Сменить шаблон' }).focus()
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(custom).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('button', { name: 'Вернуть цвета шаблона' })).toHaveCount(0)
  await expect(page.getByLabel('Линия на ленте', { exact: true })).toBeVisible()
  await expect(color(page)).toHaveValue('#17d43b')
  await palette(page).getByRole('button', { name: 'Основная' }).click()
  await expect(color(page)).not.toHaveValue('#17d43b')
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(color(page)).toHaveValue('#17d43b')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(custom).toHaveAttribute('aria-pressed', 'false')
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  const dialog = await switchTo(page, 'geometry')
  await expect(dialog.getByText(/позиций заполнено/)).toHaveCount(0)
  await expect(dialog.getByText('Доступны вне серии', { exact: true }).last()).toHaveCount(0)
  await shot(page, '06-template-switch')
  await dialog.getByRole('button', { name: 'Применить шаблон' }).click()
  const back = await switchTo(page, 'red-ribbon')
  await back.getByRole('button', { name: 'Применить шаблон' }).click()
  await expect(color(page)).toHaveValue('#17d43b')
})

test('UI-аудит: панели шаблонов, назначения и длинные имена исходников', async ({ page }) => {
  const png = await readFile(files[0])
  const names = ['punkt-android-ui-2026-12-05-release-v01.png', 'punkt-android-ui-2026-12-05-release-v02.png']
  const inputs = names.map(name => ({ name, buffer: png, mimeType: 'image/png' }))
  const other = await Promise.all(files.slice(2).map(async file => ({ name: path.basename(file), buffer: await readFile(file), mimeType: 'image/png' })))
  await openEditorWithFiles(page, 'red-ribbon', [...inputs, ...other])
  for (const id of ['red-ribbon', 'soft-diagonal', 'geometry', 'gradient-collection', 'acid-accent', 'panorama', 'neon-events']) {
    if (id !== 'red-ribbon') {
      const dialog = await switchTo(page, id)
      await dialog.getByRole('button', { name: 'Применить шаблон' }).click()
    }
    await expect(page.locator('.v3-settings summary')).toHaveText([/^Кадр/, 'Вся серия'])
    await expect(page.getByLabel('Кадров в серии')).toBeVisible()
    await expect(palette(page)).toBeVisible()
    await page.getByRole('tab', { name: 'Назначения' }).click()
    if (id === 'red-ribbon') {
      await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
      await expect(page.locator('.sources-panel').getByText('Для этого кадра исходник не требуется.')).toHaveCount(0)
    }
    if (id === 'panorama') {
      await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
      await expect(page.getByRole('combobox', { name: 'Кадры 03–04', exact: true })).toBeVisible()
    }
    await page.getByRole('tab', { name: 'Исходники' }).click()
  }
  await shot(page, '01-v3-settings-wide')
  await expect(page.locator('.source-row').first().getByRole('button', { name: `Редактировать скриншот ${names[0]}` })).toBeVisible()
  await page.setViewportSize(mobile)
  await noPageOverflow(page)
  await page.getByRole('button', { name: 'Кадры', exact: true }).click()
  await expect(page.locator('.source-row').nth(1).getByRole('button', { name: `Редактировать скриншот ${names[1]}` })).toBeVisible()
  await shot(page, '05-mobile-file-name')
})
