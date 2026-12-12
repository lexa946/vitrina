import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'

const fixtures = ['01-today', '02-calendar', '03-projects'].map(file =>
  path.resolve(`assets/punkt-screens/${file}.png`))
const evidence = process.env.VITRINA_VT_EVIDENCE
const regions = {
  name: { x: 19, y: 15, width: 110, height: 24 },
  number: { x: 192, y: 15, width: 61, height: 24 },
  side: { x: 18, y: 220, width: 64, height: 66 },
}
const templates = [
  { id: 'clean', name: 'Чистый фокус', ink: ['#FFFFFF', '#E0E6FF', '#FFFFFF'], x: 15, y: 49, width: 240, line: 35.28, bottom: 145 },
  { id: 'offset', name: 'Сдвиг', ink: ['#542818', '#754031', '#542818', '#542818'], x: 20, y: 63, width: 235, line: 35.7, bottom: 180 },
  { id: 'detail', name: 'Крупный план', ink: ['#F3ECFD', '#E0E6FF', '#F3ECFD'], x: 15, y: 49, width: 240, line: 35.28, bottom: 155 },
] as const
type Template = typeof templates[number]
type Format = 'png' | 'jpg'
const text = (hex: string) => [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16))
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')

async function openProject(page: Page, name: string) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон' }).click()
  await page.getByRole('article').filter({ has: page.getByRole('heading', { name, exact: true }) }).getByRole('button').click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
}

async function preview(page: Page) {
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  const first = page.locator('.phone-slide canvas').first()
  await expect.poll(() => first.evaluate((canvas: HTMLCanvasElement) =>
    canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data[3])).toBe(255)
}

async function exportFiles(page: Page, formats: Format[]) {
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const results: Partial<Record<Format, { archive: Buffer; frame: Uint8Array }>> = {}
  for (const format of formats) {
    await page.getByRole('button', { name: format.toUpperCase(), exact: true }).click()
    const pending = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Скачать ZIP' }).click()
    const archive = await readFile((await (await pending).path())!)
    const unpacked = unzipSync(archive)
    expect(Object.keys(unpacked)).toEqual([`01-frame.${format}`, `02-frame.${format}`, `03-frame.${format}`])
    results[format] = { archive, frame: unpacked[`01-frame.${format}`] }
  }
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
  return results
}

async function saveEvidence(page: Page, scenario: string, files: Awaited<ReturnType<typeof exportFiles>>) {
  if (!evidence) return
  const dir = path.join(evidence, scenario)
  await mkdir(dir, { recursive: true })
  for (const [format, result] of Object.entries(files)) {
    await writeFile(path.join(dir, `01-frame.${format}`), result.frame)
    await writeFile(path.join(dir, `vitrina-${format}.zip`), result.archive)
  }
  await page.screenshot({ path: path.join(dir, 'mobile.png') })
}

async function expectEditorMatches(page: Page, png: Uint8Array) {
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  const selected = page.locator('.editor-frame.selected canvas')
  await expect(selected).toHaveAttribute('width', '1080')
  const same = await selected.evaluate(async (canvas: HTMLCanvasElement, encoded) => {
    const blob = new Blob([Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0))])
    const bitmap = await createImageBitmap(blob)
    const ctx = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', { willReadFrequently: true })!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const editor = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data
    const exported = ctx.getImageData(0, 0, canvas.width, canvas.height).data
    return editor.every((channel, i) => channel === exported[i])
  }, base64(png))
  expect(same).toBe(true)
}

async function contrastSamples(page: Page, template: Template, factory: Uint8Array, png: Uint8Array, jpg: Uint8Array) {
  const marks = [regions.name, regions.number, {
    x: template.x, y: template.y - 8, width: template.width, height: template.line * 2 + 8,
  }, ...(template.id === 'offset' ? [regions.side] : [])]
  return page.locator('.phone-slide canvas').first().evaluate(async (mobile: HTMLCanvasElement, { images, marks, inks }) => {
    const width = 270
    const height = 480
    const raster = new OffscreenCanvas(width, height)
    const ctx = raster.getContext('2d', { willReadFrequently: true })!
    const pixels = (source: HTMLCanvasElement | ImageBitmap) => {
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(source, 0, 0, width, height)
      return ctx.getImageData(0, 0, width, height).data
    }
    const [factory, png, jpg] = await Promise.all(images.map(async image => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(image), ch => ch.charCodeAt(0))]))
      const data = pixels(bitmap)
      bitmap.close()
      return data
    }))
    const linear = (c: number) => c < 10.31475 ? c / 3294.6 : ((c / 255 + .055) / 1.055) ** 2.4
    const brightness = (image: Uint8ClampedArray, i: number) =>
      .2126 * linear(image[i]) + .7152 * linear(image[i + 1]) + .0722 * linear(image[i + 2])
    const delta = (image: Uint8ClampedArray, i: number, ink: number[]) =>
      Math.max(...ink.map((c, channel) => Math.abs(c - image[i + channel])))
    const variants = [pixels(mobile), png, jpg]
    return marks.map((box, field) => {
      const pairs: [number, number[]][] = []
      for (let y = Math.ceil(box.y); y < box.y + box.height; y++) {
        for (let x = box.x; x < box.x + box.width; x++) {
          const index = (y * width + x) * 4
          if (delta(factory, index, inks[field]) > 7) continue
          const out = [-4, -2, 2, 4, -width * 2, width * 2]
            .map(offset => index + offset * 4).filter(i => delta(factory, i, inks[field]) > 70)
          if (out.length) pairs.push([index, out])
        }
      }
      const ratios = variants.map(image => pairs.filter(([ink, out]) => {
        const fg = brightness(image, ink)
        return out.some(index => {
          const bg = brightness(image, index)
          return (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) >= 3.8
        })
      }).length / pairs.length)
      return { samples: pairs.length, ratios }
    })
  }, { images: [factory, png, jpg].map(base64), marks, inks: template.ink.map(text) })
}

async function accentMarks(page: Page, template: Template, control: Uint8Array, png: Uint8Array, jpg: Uint8Array) {
  return page.locator('.phone-slide canvas').first().evaluate(async (mobile: HTMLCanvasElement, { images, template, color }) => {
    const ctx = new OffscreenCanvas(1080, 1920).getContext('2d', { willReadFrequently: true })!
    const pixels = (source: HTMLCanvasElement | ImageBitmap) => {
      ctx.drawImage(source, 0, 0, 1080, 1920)
      return ctx.getImageData(0, 0, 1080, 1920).data
    }
    const [control, png, jpg] = await Promise.all(images.map(async encoded => {
      const blob = new Blob([Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0))])
      const bitmap = await createImageBitmap(blob)
      const data = pixels(bitmap)
      bitmap.close()
      return data
    }))
    const preview = pixels(mobile)
    const hasInk = (image: Uint8ClampedArray, index: number, tolerance: number) =>
      color.every((c, n) => Math.abs(c - image[index * 4 + n]) <= tolerance)
    const belowTitle = Math.ceil(template.bottom * 4) * 1080 * 4
    const sameBelowTitle = png.subarray(belowTitle).every((channel, i) => channel === control[belowTitle + i])
    const lines = [0, 1].map(line => {
      const top = Math.floor((template.y + line * template.line - 9) * 4)
      const bottom = Math.floor((template.y + line * template.line + 17) * 4)
      const mask = new Set<number>()
      for (let y = top; y < bottom; y++) {
        for (let x = template.x * 4; x < (template.x + template.width) * 4; x++) {
          const i = y * 1080 + x
          if (hasInk(png, i, 12) && !hasInk(control, i, 60)) mask.add(i)
        }
      }
      const marks = []
      while (mask.size) {
        const seed = mask.values().next().value!
        mask.delete(seed)
        const group = [seed]
        for (const i of group) {
          for (const next of [i - 1, i + 1, i - 1080, i + 1080]) {
            if (mask.delete(next)) group.push(next)
          }
        }
        if (group.length > 30) {
          marks.push({
            size: group.length,
            top: Math.min(...group.map(index => Math.floor(index / 1080))),
            jpg: group.filter(i => hasInk(jpg, i, 46)).length / group.length,
            mobile: group.filter(i => hasInk(preview, i, 55)).length / group.length,
          })
        }
      }
      return marks
    })
    return { lines, sameBelowTitle }
  }, { images: [control, png, jpg].map(base64), template, color: text(template.ink[2]) })
}

for (const template of templates) {
  test(`VT-01 ${template.name}: семь цветов в мобильной ленте, PNG и JPG`, async ({ page }) => {
    await openProject(page, template.name)
    const title = page.getByLabel('Заголовок кадра')
    await title.fill('Ёж\nВсё на день')
    if (template.id === 'offset') await page.getByLabel('Боковая подпись').fill('Задачи\nна день')
    await page.getByLabel('Имя приложения').fill('Пункт')
    await preview(page)
    const factory = (await exportFiles(page, ['png'])).png!.frame
    const colors = ['Синий', 'Зелёный', 'Персиковый', 'Лиловый', 'Тёмный', '#050505', '#FAFAFA']
    for (const color of colors) {
      await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
      if (color.startsWith('#')) await page.getByRole('textbox', { name: 'Цвет серии', exact: true }).fill(color)
      else await page.getByRole('button', { name: color, exact: true }).click()
      await preview(page)
      const files = await exportFiles(page, ['png', 'jpg'])
      const result = await contrastSamples(page, template, factory, files.png!.frame, files.jpg!.frame)
      for (const field of result) {
        expect(field.samples, color).toBeGreaterThan(8)
        expect(Math.min(...field.ratios), `${color}, ${JSON.stringify(result)}`).toBeGreaterThan(.48)
      }
      if (color === 'Тёмный') {
        if (template.id === 'offset') await saveEvidence(page, 'VT-01', files)
        await expectEditorMatches(page, files.png!.frame)
        await preview(page)
      }
    }
  })

  test(`VT-02 ${template.name}: точки Ё и ё на двух строках`, async ({ page }) => {
    await openProject(page, template.name)
    const title = page.getByLabel('Заголовок кадра')
    await title.fill('Ее\nЕе')
    await preview(page)
    const control = (await exportFiles(page, ['png'])).png!.frame
    await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
    await title.fill('Ёё\nЁё')
    await preview(page)
    const files = await exportFiles(page, ['png', 'jpg'])
    const result = await accentMarks(page, template, control, files.png!.frame, files.jpg!.frame)
    expect(result.sameBelowTitle).toBe(true)
    for (const [index, marks] of result.lines.entries()) {
      expect(marks, JSON.stringify(result)).toHaveLength(4)
      expect(Math.min(...marks.map(mark => mark.jpg))).toBeGreaterThan(.68)
      expect(Math.min(...marks.map(mark => mark.mobile))).toBeGreaterThan(.5)
      expect(Math.min(...marks.map(mark => mark.top))).toBeLessThan((template.y + index * template.line) * 4)
    }
    await expectEditorMatches(page, files.png!.frame)
    if (template.id === 'offset') {
      await title.fill('Ёж планирует\nвсё на день')
      await preview(page)
      await saveEvidence(page, 'VT-02', await exportFiles(page, ['png', 'jpg']))
    }
  })
}
