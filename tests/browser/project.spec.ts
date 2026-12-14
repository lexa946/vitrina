import { startGuestSeries } from '../guest-series'
import { assignSource } from './assign-source'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { unzipSync } from 'fflate'
import { inspectImage } from '../../src/rendering/images'
import { delayImport } from '../delayed-import'

const screenshotPaths = [
  '01-today', '02-calendar', '03-projects', '04-focus', '05-progress',
].map(name => path.resolve(`assets/punkt-screens/${name}.png`))
const fileInput = (page: Page) => page.locator('input[type=file]')
const start = (page: Page) => startGuestSeries(page)
const continueUpload = (page: Page) => page.getByRole('button', { name: 'Продолжить', exact: true })
const waitSaved = (page: Page) => expect(page.getByRole('status', { name: '' }).filter({ hasText: /^Черновик сохранён$/ })).toBeVisible()
const preview = (page: Page) => page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
const openExport = (page: Page) => page.getByRole('button', { name: 'Экспорт', exact: true }).click()
const resume = (page: Page) => page.getByRole('button', { name: 'Продолжить черновик' }).click()
const downloadButton = (page: Page) => page.getByRole('button', { name: 'Скачать ZIP' })
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

test('выход гостя отбрасывает запоздавший импорт', async ({ page }) => {
  const delayed = await delayImport(page)
  await page.goto('/')
  await start(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await fileInput(page).setInputFiles(screenshotPaths[0])
  await waitSaved(page)
  await delayed.hold()
  await fileInput(page).setInputFiles(screenshotPaths[1])
  await delayed.waiting()
  await page.getByRole('button', { name: 'СкринПак, главная' }).click()
  await expect(page.getByRole('heading', { name: 'Скриншоты для RuStore' })).toBeVisible()
  await delayed.release()
  await resume(page)
  await expect(page.getByText('Принято 1 из 10')).toBeVisible()
})

async function download(page: Page, expectedName = 'skrinpak.zip') {
  const pending = page.waitForEvent('download')
  await downloadButton(page).click({ timeout: 20_000 })
  const result = await pending
  expect(result.suggestedFilename()).toBe(expectedName)
  return readFile((await result.path())!)
}

function crc32(bytes: Uint8Array) {
  let crc = -1
  for (const byte of bytes) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return (crc ^ -1) >>> 0
}

async function verifyZip(zip: Buffer, format: 'png' | 'jpg', count: number) {
  const unpacked = unzipSync(zip)
  expect(Object.keys(unpacked)).toEqual(Array.from({ length: count }, (_, i) =>
    `${String(i + 1).padStart(2, '0')}.${format}`))
  let position = 0
  for (const [name, data] of Object.entries(unpacked)) {
    expect(zip.readUInt32LE(position)).toBe(0x04034b50)
    expect(zip.readUInt16LE(position + 8)).toBe(0)
    const nameLength = zip.readUInt16LE(position + 26)
    expect(zip.subarray(position + 30, position + 30 + nameLength).toString()).toBe(name)
    // Streaming STORE entries place their checksum and sizes after the file.
    const descriptor = position + 30 + nameLength + zip.readUInt16LE(position + 28) + data.length
    expect(zip.readUInt32LE(descriptor)).toBe(0x08074b50)
    expect(zip.readUInt32LE(descriptor + 4)).toBe(crc32(data))
    expect(zip.readUInt32LE(descriptor + 8)).toBe(data.length)
    position = descriptor + 16
    expect(data.length).toBeLessThanOrEqual(3_000_000)
    expect(await inspectImage(new Blob([new Uint8Array(data)]))).toEqual({
      mime: format === 'jpg' ? 'image/jpeg' : 'image/png', width: 1080, height: 1920,
    })
  }
  return unpacked
}

test('B: границы импорта, десять кадров и оба формата', async ({ page }) => {
  await page.goto('/')
  await start(page)
  await expect(continueUpload(page)).toBeDisabled()
  await fileInput(page).setInputFiles(screenshotPaths.slice(0, 2))
  await expect(page.getByText('Принято 2 из 10')).toBeVisible()
  await expect(continueUpload(page)).toBeDisabled()
  await fileInput(page).setInputFiles([
    ...await Promise.all([...screenshotPaths.slice(2), ...screenshotPaths, screenshotPaths[0]].map(async (file, i) => ({
      name: `кадр-${i}.png`, mimeType: 'image/png', buffer: await readFile(file),
    }))),
    { name: 'webp.webp', mimeType: 'image/webp', buffer: Buffer.from('RIFF0000WEBP') },
  ])
  await expect(page.getByText('Принято 10 из 10')).toBeVisible()
  await expect(page.getByText('В серии может быть максимум 10 кадров.')).toHaveCount(2)
  await continueUpload(page).click()
  await page.getByRole('option').last().click()
  await assignSource(page, 9, 0)
  await expect(page.locator('.source-row').first()).toContainText('кадр-7.png')
  await preview(page)
  await openExport(page)
  const startPng = Date.now()
  const png = await verifyZip(await download(page), 'png', 10)
  const pngMs = Date.now() - startPng
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать 02.png' }).click()
  const single = await pending
  expect(single.suggestedFilename()).toBe('02.png')
  expect(sha(await readFile(await single.path()))).toBe(sha(png['02.png']))
  const startJpg = Date.now()
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  const jpg = await verifyZip(await download(page), 'jpg', 10)
  await expect(page.locator('.export-settings')).toContainText('1080 × 1920 px')
  await expect(page.locator('.results th')).toHaveText(['Имя файла', 'Вес', 'Статус', ''])
  const weight = page.locator('.results tbody tr').first().locator('td').nth(1)
  await expect(weight).toHaveText(/^\d+(,\d)? КБ$/)
  await expect(weight).toHaveAttribute('title', `${jpg['01.jpg'].length} байт`)
  console.log(`B 10 кадров, PNG ${pngMs} мс, JPG ${Date.now() - startJpg} мс. Вес JPG: ${Object.values(jpg).map(item => item.length).join(', ')}`)
})

test('B/D: ошибки файлов, повторный релиз и отмена устаревшей подготовки', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать серию' }).click()
  await page.getByRole('article').filter({ hasText: 'Чистый фокус' }).getByRole('button').click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  const oversized = Buffer.from(await readFile(screenshotPaths[0]))
  oversized.writeUInt32BE(100_000, 16)
  await fileInput(page).setInputFiles([
    ...screenshotPaths.slice(0, 3).map((_, i) => ({ name: `frame-${i}.unknown`, mimeType: 'application/octet-stream', buffer: oversized })),
    { name: 'webp.webp', mimeType: 'image/webp', buffer: Buffer.from('RIFF0000WEBP') },
    { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([255, 216, 255, 217]) },
  ])
  await expect(page.getByText('Поддерживаются только PNG и JPEG.')).toBeVisible()
  await expect(page.getByText('Файл повреждён или не читается.')).toBeVisible()
  await expect(page.getByText('Изображение превышает 16 Мп или 8192 px по одной из сторон.')).toHaveCount(3)
  await fileInput(page).setInputFiles(screenshotPaths.slice(0, 3))
  await continueUpload(page).click()
  await page.getByRole('option').nth(1).click()
  await page.getByLabel('Заголовок кадра').fill('Ёж 9\nВторая строка')
  await page.getByLabel('Имя приложения').fill('Локальные задачи')
  await page.getByRole('button', { name: 'Зелёный', exact: true }).click()
  await waitSaved(page)
  await page.reload()
  await resume(page)
  await page.getByRole('option').nth(1).click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Ёж 9\nВторая строка')
  await expect(page.getByLabel('Имя приложения')).toHaveValue('Локальные задачи')
  await page.locator('.source-row').nth(1).getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByLabel('Заменить файл').setInputFiles(screenshotPaths[4])
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(page.locator('.source-row').nth(1).getByRole('button', { name: /Редактировать скриншот/ }))
    .toHaveAttribute('aria-label', 'Редактировать скриншот 05-progress.png')
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Ёж 9\nВторая строка')
  await assignSource(page, 1, 0)
  await expect(page.locator('.source-row').first()).toContainText('05-progress.png')
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(page.locator('.source-row').nth(1)).toContainText('05-progress.png')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(page.locator('.source-row').first()).toContainText('05-progress.png')
  await preview(page)
  await openExport(page)
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  await page.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(downloadButton(page)).toBeDisabled()
  await expect(page.getByText('Подготовка отменена')).toBeVisible()
  await page.getByRole('button', { name: 'Подготовить снова' }).click()
  const zip = await verifyZip(await download(page, 'локальные-задачи-rustore.zip'), 'jpg', 3)
  expect(sha(zip['01.jpg'])).not.toBe(sha(zip['02.jpg']))
})

async function exportedOffline(context: BrowserContext, page: Page) {
  await context.setOffline(true)
  await openExport(page)
  await verifyZip(await download(page, 'private-skrinpak-token-rustore.zip'), 'png', 3)
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  await verifyZip(await download(page, 'private-skrinpak-token-rustore.zip'), 'jpg', 3)
}

test('Приватность: только известные ресурсы, экспорт обоих форматов без сети', async ({ page, context }) => {
  const assets = await readdir('dist/assets')
  const allowed = new Set(['/', '/favicon.ico', ...assets.map(name => `/assets/${name}`)])
  const unexpected: string[] = []
  context.on('request', request => {
    const raw = request.url()
    const url = new URL(raw)
    if (['blob:', 'edge:', 'chrome:', 'chrome-untrusted:'].includes(url.protocol)) return
    if (url.origin !== 'http://localhost:4173' || !allowed.has(url.pathname) || url.search ||
      !['GET', 'HEAD'].includes(request.method()) || request.postData() ||
      JSON.stringify(request.headers()).includes('private-skrinpak-token')) unexpected.push(raw)
  })
  await page.goto('/')
  const previews = page.locator('.board-section img.frame-picture')
  await expect(previews).toHaveCount(5)
  await previews.evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())))
  await expect(page.locator('.demo-board canvas')).toHaveCount(0)
  await start(page)
  await fileInput(page).setInputFiles(await Promise.all(screenshotPaths.slice(0, 3).map(async (name, i) => ({
    name: `private-skrinpak-token-${i}.png`, mimeType: 'image/png', buffer: await readFile(name),
  }))))
  await continueUpload(page).click()
  await page.getByLabel('Имя приложения').fill('private-skrinpak-token')
  await page.getByLabel('Заголовок кадра').fill('private-skrinpak-token')
  await waitSaved(page)
  await page.reload()
  await resume(page)
  await expect(page.getByLabel('Имя приложения')).toHaveValue('private-skrinpak-token')
  await expect(page.locator('.editor-frame.selected canvas')).toHaveAttribute('width', '1080')
  await page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByLabel('Заменить файл').setInputFiles(screenshotPaths[3])
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }))
    .toHaveAttribute('aria-label', 'Редактировать скриншот 04-focus.png')
  await preview(page)
  await expect.poll(() => page.locator('.phone-slide canvas').last().evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data[3])).toBe(255)
  await exportedOffline(context, page)
  expect(unexpected).toEqual([])
})

test('D: поздний ZIP после отмены и перестановки, сбой worker и повтор', async ({ page }) => {
  await page.addInitScript(() => {
    class DelayedWorker extends Worker {
      crashNext = false
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        const delayArchive = (event: MessageEvent) => {
          if (event.data.output instanceof Blob && event.data.output.type === 'application/zip') {
            event.stopImmediatePropagation()
            this.removeEventListener('message', delayArchive)
            setTimeout(() => this.dispatchEvent(new MessageEvent('message', { data: event.data })), 600)
          }
        }
        this.addEventListener('message', delayArchive)
        window.addEventListener('acceptance:crash-next-encode', () => { this.crashNext = true })
      }

      postMessage(message: { task?: string }) {
        if (this.crashNext && message.task === 'encode') {
          this.terminate()
          this.dispatchEvent(new ErrorEvent('error'))
        } else super.postMessage(message)
      }
    }
    window.Worker = DelayedWorker
  })
  await page.goto('/')
  await start(page)
  await fileInput(page).setInputFiles(screenshotPaths.slice(0, 3))
  await continueUpload(page).click()
  await preview(page)
  await openExport(page)
  await expect(page.getByText('Собираем ZIP')).toBeVisible()
  await page.getByRole('button', { name: 'Отменить', exact: true }).click()
  await expect(downloadButton(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  await page.getByRole('option').nth(1).click()
  await assignSource(page, 1, 0)
  await expect(page.locator('.source-row').first()).toContainText('02-calendar.png')
  await preview(page)
  await page.evaluate(() => window.dispatchEvent(new Event('acceptance:crash-next-encode')))
  await openExport(page)
  await expect(page.getByText('Обработка изображения прервалась. Повторите попытку.')).toBeVisible()
  await expect(downloadButton(page)).toBeDisabled()
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  const zip = await verifyZip(await download(page), 'jpg', 3)
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  await assignSource(page, 0, 1)
  await preview(page)
  await openExport(page)
  const inverse = await verifyZip(await download(page), 'jpg', 3)
  expect(sha(zip['01.jpg'])).not.toBe(sha(inverse['01.jpg']))
  expect(sha(zip['03.jpg'])).toBe(sha(inverse['03.jpg']))
})

test('предупреждение компоновки открывает тот же кадр после перестановки', async ({ page }) => {
  await page.goto('/')
  await start(page)
  await fileInput(page).setInputFiles(screenshotPaths.slice(0, 3))
  await continueUpload(page).click()
  await page.getByLabel('Заголовок кадра').fill('Кадр 𠮷𠮷')
  await expect(page.getByRole('status').filter({ hasText: 'Заголовок содержит символы' })).toHaveCount(1)
  await assignSource(page, 0, 1)
  await preview(page)
  await openExport(page)
  const warning = page.getByRole('region', { name: 'Предупреждения' }).getByRole('listitem')
    .filter({ hasText: 'Заголовок содержит символы' })
  await expect(warning).toHaveCount(1)
  await expect(warning).toContainText('Кадр 02')
  await expect(downloadButton(page)).toBeEnabled()
  await warning.getByRole('button', { name: 'Перейти к кадру' }).click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Кадр 𠮷𠮷')
  await expect(page.getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
})

test('B/D: проблемная строка блокирует ZIP и возвращает к кадру после перестановки', async ({ page }) => {
  await page.addInitScript(() => {
    class LimitWorker extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', event => {
          const output = event.data.output
          if (output?.blob?.type === 'image/png' && this.rejectNext) {
            this.rejectNext = false
            Object.assign(output, { blob: null, issue: 'OverLimit', bytes: 3_000_001 })
          }
        })
      }

      rejectNext = false
      postMessage(message: { task?: string; input?: { target?: { index?: number }; format?: string } }) {
        if (message.task === 'encode' && message.input?.format === 'png' && message.input.target?.index === 1) {
          this.rejectNext = true
        }
        super.postMessage(message)
      }
    }
    window.Worker = LimitWorker
  })
  await page.goto('/')
  await start(page)
  await fileInput(page).setInputFiles(screenshotPaths.slice(0, 3))
  await continueUpload(page).click()
  await assignSource(page, 0, 1)
  await expect(page.locator('.source-row').nth(1)).toContainText('01-today.png')
  await preview(page)
  await openExport(page)
  const failed = page.getByRole('row').filter({ hasText: 'Превышен лимит' })
  await expect(failed).toContainText('02.png')
  await expect(downloadButton(page)).toBeDisabled()
  const evidence = process.env.SKRINPAK_EDITOR_EVIDENCE
  if (evidence) {
    await mkdir(evidence, { recursive: true })
    await page.screenshot({ path: path.join(evidence, '18-export-blocked.png') })
  }
  await failed.getByRole('button', { name: 'Перейти к кадру' }).click()
  await expect(page.locator('.source-row.chosen')).toContainText('01-today.png')
  await preview(page)
  await openExport(page)
  await page.getByRole('button', { name: 'JPG', exact: true }).click()
  await expect(downloadButton(page)).toBeEnabled()
})
