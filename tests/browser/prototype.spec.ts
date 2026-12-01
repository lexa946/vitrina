import { expect, test } from '@playwright/test'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import path from 'node:path'

test('A: образец в редакторе, ленте и PNG', async ({ page, browser }) => {
  const demo = process.env.VITRINA_ACCEPTANCE_DIR
  await page.goto('/#prototype')
  const first = page.locator('.editor-frame.selected canvas')
  await expect(first).toHaveAttribute('width', '1080')
  await expect.poll(() => page.locator('.editor-frame canvas').last().evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data[3])).toBe(255)
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('День под\nконтролем')
  if (demo) {
    await mkdir(demo, { recursive: true })
    await page.screenshot({ path: `${demo}/editor.png` })
  }
  const singleDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать PNG кадра' }).click()
  const png = await readFile((await (await singleDownload).path())!)
  if (demo) await writeFile(`${demo}/01-frame.png`, png)
  const same = await first.evaluate(async (canvas: HTMLCanvasElement, bytes: number[]) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0)
    const { width, height } = canvas
    const a = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
    const b = ctx.getImageData(0, 0, width, height).data
    bitmap.close()
    let mismatches = 0
    let maximumError = 0
    let firstDifference = ''
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue
      maximumError = Math.max(maximumError, Math.abs(a[i] - b[i]))
      if (mismatches++ === 0) firstDifference = `${i}: ${a[i]} / ${b[i]}`
    }
    return { width, height, mismatches, maximumError, firstDifference }
  }, [...png])
  expect(same).toEqual({ width: 1080, height: 1920, mismatches: 0, maximumError: 0, firstDifference: '' })
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).last().click()
  await expect(page.getByRole('heading', { name: 'Предпросмотр в RuStore' })).toBeVisible()
  await expect.poll(() => page.locator('.phone-slide canvas').last().evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data[3])).toBe(255)
  if (demo) await page.screenshot({ path: `${demo}/mobile-preview.png` })
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  const zipDownload = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  const zip = unzipSync(await readFile((await (await zipDownload).path())!))
  expect(Object.keys(zip)).toEqual(['01-frame.jpg', '02-frame.jpg', '03-frame.jpg', '04-frame.jpg', '05-frame.jpg'])
  if (demo) {
    await writeFile(`${demo}/01-frame.jpg`, zip['01-frame.jpg'])
    console.log(`A ${browser.version()}, PNG ${png.length}, JPG ${Object.values(zip).map(frame => frame.length).join(', ')} байт`)
  }
})

test('A: дополнительные строки, замена глифа и переполнение', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Загрузить скриншоты' }).click()
  await page.locator('input[type=file]').setInputFiles([
    '01-today', '02-calendar', '03-projects', '04-focus', '05-progress',
  ].map(name => path.resolve(`assets/punkt-screens/${name}.png`)))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  const titles = [
    'Ёж и ёлка\nПункт 42', '№ 12 как\nна ладони', 'Длинноесловобезпробелов',
    'Строка\n\nРазрыв', 'Проверка 🧪\nДве строки\nТри строки\nЧетыре строки',
  ]
  for (const [index, title] of titles.entries()) {
    await page.getByRole('option').nth(index).click()
    await page.getByLabel('Заголовок кадра').fill(title)
  }
  await expect(page.getByText('Заголовок не помещается. Сократите его.')).toBeVisible()
  await expect(page.getByText('Заголовок содержит символы, которых нет в шрифте.')).toBeVisible()
  await expect.poll(() => page.locator('.editor-frame canvas').evaluateAll(nodes => nodes.map(node => {
    const canvas = node as HTMLCanvasElement
    const scale = canvas.width / 270
    const pixels = canvas.getContext('2d')!.getImageData(0, 49 * scale, canvas.width, 45 * scale).data
    return pixels.some((channel, i) => i % 4 === 0 && channel > 240 &&
      pixels[i + 1] > 240 && pixels[i + 2] > 240 && pixels[i + 3] === 255)
  }))).toEqual(titles.map(() => true))
  const demo = process.env.VITRINA_ACCEPTANCE_DIR
  if (demo) {
    await mkdir(demo, { recursive: true })
    await page.screenshot({ path: `${demo}/typography-cases.png` })
  }
})
