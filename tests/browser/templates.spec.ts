import { assignSource } from './assign-source'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { inspectImage } from '../../src/rendering/images'

const fixtures = ['01-today', '02-calendar', '03-projects', '04-focus'].map(file =>
  path.resolve(`assets/punkt-screens/${file}.png`))
const archiveDir = process.env.SKRINPAK_ACCEPTANCE_DIR

async function screenshot(page: Page, name: string) {
  if (!archiveDir) return
  await mkdir(archiveDir, { recursive: true })
  await page.screenshot({ path: `${archiveDir}/${name}.png` })
}

async function waitForPictures(locator: Locator, count: number) {
  await expect(locator).toHaveCount(count)
  await expect.poll(() => locator.evaluateAll(nodes => nodes.map(node =>
    (node as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data[3],
  ))).toEqual(Array(count).fill(255))
}

async function useTemplate(page: Page, title: string) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон' }).click()
  const covers = page.locator('.template-art img')
  await expect(covers).toHaveCount(12)
  await covers.evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())))
  await expect(page.locator('.template-art canvas')).toHaveCount(0)
  await screenshot(page, 'catalog')
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name: title }) }).getByRole('button').click()
  const frames = page.locator('.template-board img.frame-picture')
  await expect(frames).toHaveCount(5)
  await frames.evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())))
  await expect(page.locator('.template-board canvas')).toHaveCount(0)
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
}

async function preview(page: Page) {
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await waitForPictures(page.locator('.phone-slide canvas'), 3)
}

async function download(page: Page, format: 'png' | 'jpg' = 'png') {
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  if (format === 'jpg') await page.getByRole('button', { name: 'JPG', exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  const zip = unzipSync(await readFile((await (await pending).path())!))
  expect(Object.keys(zip)).toEqual([`01-frame.${format}`, `02-frame.${format}`, `03-frame.${format}`])
  for (const data of Object.values(zip)) {
    expect(await inspectImage(new Blob([new Uint8Array(data)]))).toEqual({
      mime: format === 'jpg' ? 'image/jpeg' : 'image/png', width: 1080, height: 1920,
    })
    expect(data.length).toBeLessThanOrEqual(3_000_000)
  }
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
  return zip
}

async function canvasPixel(locator: Locator, x: number, y: number) {
  return locator.evaluate((canvas: HTMLCanvasElement, { x, y }) => {
    const scale = canvas.width / 270
    return [...canvas.getContext('2d')!.getImageData(x * scale, y * scale, 1, 1).data]
  }, { x, y })
}

async function pngPixel(page: Page, png: Uint8Array, x: number, y: number) {
  return page.evaluate(async ({ base64, x, y }) => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    return [...ctx.getImageData(x * 4, y * 4, 1, 1).data]
  }, { base64: Buffer.from(png).toString('base64'), x, y })
}

test('Сдвиг: каталог, редактируемая подпись и восстановление после замены', async ({ page }) => {
  await useTemplate(page, 'Сдвиг')
  await page.locator('input[type=file]').setInputFiles(fixtures.slice(0, 3))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  const caption = page.getByLabel('Боковая подпись')
  const title = page.getByLabel('Заголовок кадра')
  await expect(caption).toHaveValue('')
  await expect(title).toHaveValue('')
  await title.fill('Планы\nна неделю')
  await caption.fill('Неделя\nв одном\nместе')
  await assignSource(page, 0, 1)
  await expect(caption).toHaveValue('Неделя\nв одном\nместе')
  await page.getByRole('option').first().click()
  await expect(caption).toHaveValue('')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await page.getByRole('option').nth(1).click()
  await expect(caption).toHaveValue('Неделя\nв одном\nместе')
  await page.locator('.source-row').nth(1).getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByLabel('Заменить файл').setInputFiles(fixtures[3])
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(page.locator('.source-row').nth(1).getByRole('button', { name: /Редактировать скриншот/ }))
    .toHaveAttribute('aria-label', 'Редактировать скриншот 04-focus.png')
  await expect(caption).toHaveValue('Неделя\nв одном\nместе')
  await expect(title).toHaveValue('Планы\nна неделю')
  await waitForPictures(page.locator('.editor-frame canvas'), 3)
  await screenshot(page, 'offset-editor')
  const line = await canvasPixel(page.locator('.editor-frame.selected canvas'), 36, 218)
  await preview(page)
  const zipped = await download(page)
  expect(await pngPixel(page, zipped['02-frame.png'], 36, 218)).toEqual(line)
  expect(await pngPixel(page, zipped['01-frame.png'], 36, 218)).not.toEqual(line)
  const jpg = await download(page, 'jpg')
  if (archiveDir) {
    await writeFile(`${archiveDir}/offset-frame.png`, zipped['02-frame.png'])
    await writeFile(`${archiveDir}/offset-frame.jpg`, jpg['02-frame.jpg'])
  }
})

test('Крупный план: область на исходнике, клавиатура, экспорт и сброс при замене', async ({ page }) => {
  await useTemplate(page, 'Крупный план')
  await page.locator('input[type=file]').evaluate(async (input: HTMLInputElement) => {
    const canvas = new OffscreenCanvas(960, 640)
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#164ad8'
    ctx.fillRect(0, 0, 960, 640)
    ctx.fillStyle = '#ee151f'
    ctx.fillRect(0, 0, 384, 300)
    ctx.fillStyle = '#1ac04f'
    ctx.fillRect(576, 300, 384, 340)
    const png = await canvas.convertToBlob()
    const files = new DataTransfer()
    for (let i = 1; i <= 3; i++) files.items.add(new File([png], `сетка-${i}.png`, { type: 'image/png' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  const canvas = page.locator('.editor-frame.selected canvas')
  await expect(canvas).toHaveAttribute('width', '1080')
  const absent = await canvasPixel(canvas, 135, 318)
  const choose = page.getByRole('button', { name: 'Выбрать область увеличения' })
  await expect(page.getByRole('button', { name: 'Убрать выноску' })).toHaveCount(0)
  await page.getByLabel('Заголовок кадра').fill('Смотрите\nближе')
  await choose.click()
  const crop = page.getByRole('dialog', { name: 'Область увеличения' })
  const image = crop.getByRole('group', { name: 'Рамка на исходном экране' })
  await expect(crop.getByRole('button', { name: 'Применить область' })).toBeEnabled()
  const box = (await image.boundingBox())!
  const frame = crop.locator('.crop-outline')
  const before = await frame.getAttribute('style')
  const viewport = (await crop.locator('.crop-viewport').boundingBox())!
  expect(box.y).toBeGreaterThan(viewport.y)
  await page.mouse.click(viewport.x + 10, viewport.y + 6)
  await expect(frame).toHaveAttribute('style', before!)
  await page.mouse.move(box.x + box.width * .1, box.y + box.height * .12)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .41, box.y + box.height * .29, { steps: 5 })
  await page.mouse.up()
  await expect(frame).not.toHaveAttribute('style', before!)
  const dragged = await frame.getAttribute('style')
  await image.press('ArrowRight')
  await expect(frame).not.toHaveAttribute('style', dragged!)
  await screenshot(page, 'detail-crop')
  await crop.getByRole('button', { name: 'Применить область' }).click()
  await expect(page.getByRole('button', { name: 'Убрать выноску' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Удалить кадр|Кадр \d+ (раньше|позже)/ })).toHaveCount(0)
  const red = [238, 21, 31, 255]
  expect(absent).not.toEqual(red)
  await expect.poll(() => canvasPixel(canvas, 135, 318)).toEqual(red)
  await assignSource(page, 0, 1)
  await expect(page.locator('.source-row').nth(1)).toContainText('сетка-1.png')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await page.getByRole('option').nth(1).click()
  await expect(page.getByRole('button', { name: 'Изменить область увеличения' })).toBeVisible()
  await preview(page)
  expect(await canvasPixel(page.locator('.phone-slide canvas').nth(1), 135, 318)).toEqual(red)
  expect(await canvasPixel(page.locator('.phone-slide canvas').first(), 135, 318)).not.toEqual(red)
  const zipped = await download(page)
  expect(await pngPixel(page, zipped['02-frame.png'], 135, 318)).toEqual(red)
  expect(await pngPixel(page, zipped['01-frame.png'], 135, 318)).not.toEqual(red)
  const jpg = await download(page, 'jpg')
  if (archiveDir) {
    await writeFile(`${archiveDir}/detail-frame.png`, zipped['02-frame.png'])
    await writeFile(`${archiveDir}/detail-frame.jpg`, jpg['02-frame.jpg'])
  }
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  await page.getByRole('button', { name: 'Изменить область увеличения' }).click()
  await page.getByRole('button', { name: 'Отмена', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Изменить область увеличения' })).toBeVisible()
  await page.locator('.source-row').nth(1).getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByLabel('Заменить файл').setInputFiles(fixtures[0])
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(page.locator('.source-row').nth(1).getByRole('button', { name: /Редактировать скриншот/ }))
    .toHaveAttribute('aria-label', 'Редактировать скриншот 01-today.png')
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Смотрите\nближе')
  await expect(choose).toBeVisible()
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(page.getByRole('button', { name: 'Изменить область увеличения' })).toBeVisible()
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(choose).toBeVisible()
  await choose.click()
  const punkt = crop.getByRole('group', { name: 'Рамка на исходном экране' })
  await expect(crop.getByRole('button', { name: 'Применить область' })).toBeEnabled()
  const screen = (await punkt.boundingBox())!
  await page.mouse.click(screen.x + screen.width * .5, screen.y + screen.height * .24)
  await screenshot(page, 'detail-crop-punkt')
  await crop.getByRole('button', { name: 'Применить область' }).click()
  await expect(page.getByRole('button', { name: 'Изменить область увеличения' })).toBeVisible()
  await preview(page)
  const revised = await download(page, 'jpg')
  expect(Buffer.from(revised['02-frame.jpg']).equals(Buffer.from(jpg['02-frame.jpg']))).toBe(false)
  if (archiveDir) await writeFile(`${archiveDir}/detail-punkt.jpg`, revised['02-frame.jpg'])
})

test('Крупный план: длина серии не удаляет исходники и ограничивает экспорт', async ({ page }) => {
  await useTemplate(page, 'Крупный план')
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  const count = page.getByLabel('Кадров в серии')
  const plus = page.getByRole('button', { name: 'Увеличить количество кадров' })
  const cards = page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')
  await expect(count).toHaveText('4')
  await cards.last().click()
  await page.getByLabel('Заголовок кадра').fill('Четвёртый')
  await page.getByRole('button', { name: 'Уменьшить количество кадров' }).click()
  await expect(count).toHaveText('3')
  await expect(cards).toHaveCount(3)
  await expect(page.locator('.source-row')).toHaveCount(4)
  await expect(page.getByText('Вне серии', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await expect(page.locator('.mini-strip button')).toHaveCount(3)
  await expect(page.getByRole('button', { name: 'Экспорт', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  await plus.click()
  await cards.last().click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Четвёртый')
  await plus.click()
  await expect(count).toHaveText('5')
  await expect(cards).toHaveCount(5)
  await expect(page.locator('.empty-frame')).toHaveCount(0)
  await cards.last().click()
  await waitForPictures(cards.last().locator('canvas'), 1)
  await page.getByLabel('Заголовок кадра').fill('Пятый')
  await page.getByRole('tab', { name: 'Назначения' }).click()
  const assignments = page.locator('.source-assignments select')
  await expect(assignments).toHaveCount(5)
  await expect(assignments.last()).toHaveValue('')
  await assignments.last().selectOption({ label: '04-focus.png' })
  await expect(assignments.nth(3)).toHaveValue('')
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Пятый')
  await cards.nth(3).click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Четвёртый')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(cards).toHaveCount(5)
  await cards.nth(3).click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Четвёртый')
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(assignments.nth(3)).toHaveValue('')
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Экспорт', exact: true })).toBeDisabled()
  await expect(page.locator('.mini-strip button')).toHaveCount(5)
})
