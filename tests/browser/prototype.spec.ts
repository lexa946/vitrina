import { startGuestSeries } from '../guest-series'
import { expect, test } from '@playwright/test'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import path from 'node:path'

test('A: образец в редакторе, ленте и PNG', async ({ page, browser }) => {
  const demo = process.env.SKRINPAK_ACCEPTANCE_DIR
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

test('лента телефона листается мышью, касанием и с клавиатуры', async ({ page }) => {
  await page.goto('/#prototype')
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).last().click()
  const rail = page.locator('.phone-rail')
  const thumbnail = (frame: string) => page.getByRole('button', { name: `Показать кадр ${frame}` })
  const aligned = (index: number) => expect.poll(() => rail.evaluate((node, i) =>
    Math.abs(node.scrollLeft - (node.children[i] as HTMLElement).offsetLeft), index)).toBeLessThan(2)
  await expect(rail).toBeVisible()
  const box = (await rail.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2

  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 70, y, { steps: 6 })
  await page.mouse.up()
  await page.waitForTimeout(400)
  expect(await rail.evaluate(node => node.scrollLeft)).toBeCloseTo(70, 0)

  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 70, y, { steps: 6 })
  await page.mouse.up()
  await expect(thumbnail('01')).toHaveAttribute('aria-current', 'true')
  await aligned(0)

  await rail.press('End')
  await expect(thumbnail('05')).toHaveAttribute('aria-current', 'true')
  await aligned(4)
  await rail.press('Home')
  await aligned(0)
  await thumbnail('05').click()
  await expect(thumbnail('05')).toHaveAttribute('aria-current', 'true')
  await aligned(4)
  await rail.press('Home')
  await aligned(0)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + 80, y }] })
  for (const distance of [25, 55, 100, 145]) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 80 - distance, y }] })
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(thumbnail('01')).not.toHaveAttribute('aria-current', 'true')
  await cdp.detach()
})

test('A: дополнительные строки, замена глифа и переполнение', async ({ page }) => {
  await page.goto('/')
  await startGuestSeries(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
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
  await expect(page.getByText('Заголовок кадра не помещается')).toBeVisible()
  await expect(page.getByText('Заголовок содержит символы, которых нет в шрифте.')).toBeVisible()
  await expect.poll(() => page.locator('.editor-frame canvas').evaluateAll(nodes => nodes.map(node => {
    const canvas = node as HTMLCanvasElement
    const scale = canvas.width / 270
    const pixels = canvas.getContext('2d')!.getImageData(0, 49 * scale, canvas.width, 45 * scale).data
    return pixels.some((channel, i) => i % 4 === 0 && channel > 240 &&
      pixels[i + 1] > 240 && pixels[i + 2] > 240 && pixels[i + 3] === 255)
  }))).toEqual(titles.map(() => true))
  const demo = process.env.SKRINPAK_ACCEPTANCE_DIR
  if (demo) {
    await mkdir(demo, { recursive: true })
    await page.screenshot({ path: `${demo}/typography-cases.png` })
  }
})

test('с главной можно изменить пример и начать пустую серию', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Попробовать на примере').click()
  await expect(page.locator('.topbar .demo-banner')).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Этапы проекта' })).toHaveCount(0)
  const title = page.getByLabel('Заголовок кадра')
  await title.fill('Планы на день')
  await title.blur()
  await button('Отменить действие').click()
  await expect(title).toHaveValue('День под\nконтролем')
  await button('Повторить действие').click()
  await expect(title).toHaveValue('Планы на день')
  const color = page.getByLabel('Цвет текста', { exact: true })
  await color.fill('#224466')
  await expect(color).toHaveValue('#224466')
  await page.getByRole('tab', { name: 'Назначения' }).click()
  const first = page.locator('.source-assignments select').first()
  await first.selectOption('demo-1')
  await expect(first).toHaveValue('demo-1')
  await button('Сменить шаблон').click()
  await page.getByLabel('Выбранный шаблон').selectOption('offset')
  await button('Применить шаблон').click()
  await expect(page.locator('.editor-toolbar')).toContainText('Сдвиг')
  await button('Создать свой проект').click()
  await expect(page.getByRole('heading', { name: 'Шаблоны серий' })).toBeVisible()
  await page.getByRole('article').filter({ hasText: 'Сдвиг' }).getByRole('button').click()
  await button('Использовать шаблон').click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await expect(page).toHaveURL('/')
  await expect(page.locator('.demo-banner')).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: 'Этапы проекта' })).toHaveCount(0)
})

test('пример доступен с телефона без горизонтальной прокрутки', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/')
  const demo = page.getByRole('button', { name: 'Попробовать на примере' })
  await expect(page.getByRole('button', { name: 'Создать серию' })).toBeInViewport()
  await expect(demo).toBeInViewport()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360)
  await demo.click()
  await expect(page.locator('.editor')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Создать свой проект' })).toBeInViewport()
  await page.getByRole('button', { name: 'Настройки' }).click()
  await page.getByLabel('Заголовок кадра').fill('Новый день')
  await page.getByRole('button', { name: 'СкринПак, главная' }).click()
  await expect(page.getByRole('button', { name: 'Продолжить черновик' })).toHaveCount(0)
  await demo.click()
  await page.getByRole('button', { name: 'Настройки' }).click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('День под\nконтролем')
})
