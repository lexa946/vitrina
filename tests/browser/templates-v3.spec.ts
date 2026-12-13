import { setSeriesCount } from '../series-count'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { inspectImage } from '../../src/rendering/images'

const templates = ['red-ribbon', 'soft-diagonal', 'geometry', 'gradient-collection', 'acid-accent', 'panorama', 'neon-events']
const fixtures = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))
const evidence = process.env.SKRINPAK_V3_EVIDENCE

async function openTrial(page: Page, id: string, files = fixtures) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.getByLabel('Скриншоты для примерки').setInputFiles(files)
  await expect(page.getByText(`Загружено · ${files.length} из 10`)).toBeVisible()
  await page.locator(`.template-card:has(.template-art.${id})`).getByRole('button', { name: 'Открыть в редакторе' }).click()
}

test('Колесо прокручивает карточки на холсте без изменения масштаба', async ({ page }) => {
  await openTrial(page, 'red-ribbon')
  const strip = page.locator('.editor-strip')
  const scale = page.locator('.stage-footer code')
  await page.getByRole('button', { name: 'Увеличить масштаб' }).click()
  const zoom = await scale.innerText()
  const offset = () => strip.evaluate(node => node.scrollLeft)
  await strip.hover()
  const start = await offset()
  await page.mouse.wheel(0, 120)
  await expect.poll(offset).toBeGreaterThan(start)
  await expect(scale).toHaveText(zoom)
  await page.mouse.wheel(0, -120)
  await expect.poll(offset).toBe(start)
  await expect(scale).toHaveText(zoom)
})

test('Удаление исходника из редактора и отмена', async ({ page }) => {
  await openTrial(page, 'red-ribbon')
  const rows = page.locator('.source-row')
  const remove = page.getByRole('button', { name: 'Удалить исходник 02-calendar.png' })
  await remove.click()
  await expect(rows).toHaveCount(4)
  await expect(remove).toHaveCount(0)
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(rows).toHaveCount(5)
  await expect(remove).toBeVisible()
})

test('Смена шаблона сразу показывает следующий шаблон', async ({ page }) => {
  await openTrial(page, 'red-ribbon')
  const dialog = page.getByRole('dialog', { name: 'Сменить шаблон' })
  const previews = dialog.locator('.comparison-strip canvas')
  for (const id of ['neon-events', 'geometry']) {
    await page.getByRole('button', { name: 'Сменить шаблон' }).click()
    await expect(previews).toHaveCount(8)
    const select = dialog.getByLabel('Выбранный шаблон')
    await select.selectOption(id)
    await expect(previews).toHaveCount(8)
    await expect(dialog.locator('canvas[width="180"]')).toHaveCount(8)
    await expect(select.locator('option[value="red-ribbon"]')).toBeDisabled()
    await select.selectOption('panorama')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }
})

async function download(page: Page, count: number, format: 'png' | 'jpg') {
  await page.getByRole('button', { name: format.toUpperCase(), exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click({ timeout: 45_000 })
  const zip = await readFile((await (await pending).path())!)
  const files = unzipSync(zip)
  expect(Object.keys(files)).toEqual(Array.from({ length: count }, (_, i) =>
    `${String(i + 1).padStart(2, '0')}-frame.${format}`))
  for (const bytes of Object.values(files)) {
    expect(bytes.byteLength).toBeLessThanOrEqual(3_000_000)
    expect(await inspectImage(new Blob([bytes]))).toEqual({
      width: 1080, height: 1920, mime: format === 'jpg' ? 'image/jpeg' : 'image/png',
    })
  }
  return { zip, files }
}

for (const id of templates) test(`V3 ${id}: каталог, палитры и архивы на 3, 4, 5, 7 и 10 кадров`, async ({ page }) => {
  test.setTimeout(240_000)
  await openTrial(page, id, [...fixtures, ...fixtures])
  const palette = page.getByLabel('Цветовая палитра')
  await page.getByLabel('Заголовок кадра').fill('День под\nконтролем')
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('День под\nконтролем')
  for (const count of [4, 3, 5, 7, 10]) {
    await setSeriesCount(page, count)
    await palette.getByRole('button', { name: count === 4 ? 'Альтернативная' : 'Основная' }).click()
    await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
    const rail = page.getByLabel('Лента скриншотов')
    await expect(rail.locator('.phone-slide')).toHaveCount(count)
    if (count === 4) await expectPhoneGaps(rail)
    await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
    const png = await download(page, count, 'png')
    const jpg = await download(page, count, 'jpg')
    await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
    await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
    if (count === 4) {
      await palette.getByRole('button', { name: 'Основная' }).click()
      await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
      await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
      const primary = await download(page, count, 'png')
      expect(png.files['01-frame.png']).not.toEqual(primary.files['01-frame.png'])
      if (evidence) {
        const folder = path.resolve(evidence, id)
        await mkdir(folder, { recursive: true })
        await writeFile(path.join(folder, 'primary.zip'), primary.zip)
        await writeFile(path.join(folder, 'alternative.jpg.zip'), jpg.zip)
      }
      await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
      await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
    }
  }
})

async function expectPhoneGaps(rail: ReturnType<Page['locator']>) {
  const gaps = await rail.locator('.phone-slide').evaluateAll(slides => slides.slice(1).map((slide, i) => {
    const previous = slides[i].getBoundingClientRect()
    return (slide.getBoundingClientRect().left - previous.right) / previous.width * 1080
  }))
  expect(gaps.length).toBeGreaterThan(0)
  for (const gap of gaps) expect(gap).toBeCloseTo(52, 0)
}

test('Геометрия восстанавливает настройки после смены шаблона и показывает зазоры между всеми пятью кадрами', async ({ page }) => {
  await openTrial(page, 'geometry')
  const count = page.getByLabel('Кадров в серии')
  const heading = page.getByLabel('Заголовок кадра')
  const palette = page.getByLabel('Цветовая палитра')
  const sharedSlot = page.getByRole('combobox', { name: 'Кадры 02–03', exact: true })
  await setSeriesCount(page, 5)
  await heading.fill('Геометрия\nна каждый день')
  await palette.getByRole('button', { name: 'Альтернативная' }).click()
  const cards = page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')
  await cards.nth(1).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await sharedSlot.selectOption({ label: '05-progress.png' })
  const switchTo = async (id: string) => {
    await page.getByRole('button', { name: 'Сменить шаблон' }).click()
    const dialog = page.getByRole('dialog', { name: 'Сменить шаблон' })
    await dialog.getByLabel('Выбранный шаблон').selectOption(id)
    await dialog.getByRole('button', { name: 'Применить шаблон' }).click()
  }
  const expectGeometry = async () => {
    await expect(count).toHaveText('5')
    await expect(heading).toHaveValue('Геометрия\nна каждый день')
    await expect(palette.getByRole('button', { name: 'Альтернативная' })).toHaveAttribute('aria-pressed', 'true')
    await cards.nth(1).click()
    await page.getByRole('tab', { name: 'Назначения' }).click()
    await expect(sharedSlot.locator('option:checked')).toHaveText('05-progress.png')
    await cards.first().click()
    await page.getByRole('tab', { name: 'Исходники' }).click()
    await expect(page.locator('.source-row')).toHaveCount(5)
  }
  await cards.first().click()
  await switchTo('panorama')
  await expect(count).toHaveText('4')
  await heading.fill('Панорама')
  await switchTo('geometry')
  await expectGeometry()
  await switchTo('panorama')
  await expect(heading).toHaveValue('Панорама')
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await switchTo('geometry')
  await expectGeometry()
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  const rail = page.getByLabel('Лента скриншотов')
  await expect(rail.locator('.phone-slide')).toHaveCount(5)
  await expectPhoneGaps(rail)
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  await download(page, 5, 'png')
})

test('V3: базовые раскладки сверяются с PNG дизайнера', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('http://localhost:4174/')
  for (const id of templates) {
    const scores = await page.evaluate(async ({ id }) => {
      const demoModule = '/src/templates/demo.ts', outputModule = '/src/templates/output-frames.ts', workerModule = '/src/rendering/worker-client.ts'
      const { demoProjects, loadDemo } = await import(demoModule)
      const { outputFrames } = await import(outputModule)
      const { work } = await import(workerModule)
      const sources = await loadDemo()
      const root = document.createElement('main')
      root.style.cssText = 'background:#fff;display:grid;grid-template-columns:repeat(4,180px);gap:10px;padding:12px;width:max-content'
      const previous = document.getElementById('v3-comparison')
      previous?.remove()
      root.id = 'v3-comparison'
      document.body.replaceChildren(root)
      const referenceRow: HTMLCanvasElement[] = []
      const scores: number[] = []
      for (const target of outputFrames(demoProjects[id], sources)) {
        const { bitmap } = await work('render', { target, width: 180 })
        const canvas = document.createElement('canvas'), reference = document.createElement('canvas')
        canvas.width = reference.width = 180
        canvas.height = reference.height = 320
        const ctx = canvas.getContext('2d')!, ref = reference.getContext('2d')!
        ctx.drawImage(bitmap, 0, 0)
        bitmap.close()
        const input = await fetch(`/tests/fixtures/templates/${id}/reference-${String(target.index + 1).padStart(2, '0')}.png`)
        if (!input.ok) throw new Error(`Missing reference: ${input.url}`)
        const expected = await createImageBitmap(await input.blob())
        ref.drawImage(expected, 0, 0, 180, 320)
        expected.close()
        root.append(canvas)
        referenceRow.push(reference)
        const a = ctx.getImageData(0, 0, 180, 320).data, b = ref.getImageData(0, 0, 180, 320).data
        let score = 0
        for (let i = 0; i < a.length; i++) score += Math.abs(a[i] - b[i])
        scores.push(score / a.length)
      }
      root.append(...referenceRow)
      return scores
    }, { id })
    console.log(id, scores.map(score => score.toFixed(2)).join(' '))
    expect(Math.max(...scores)).toBeLessThan(14)
    if (evidence) {
      await mkdir(path.resolve(evidence, id), { recursive: true })
      await page.locator('#v3-comparison').screenshot({ path: path.resolve(evidence, id, 'visual.png') })
      if (id === 'panorama') {
        const pending = page.waitForEvent('download')
        await page.evaluate(async () => {
          const demoModule = '/src/templates/demo.ts', exportModule = '/src/export/prepare-export.ts'
          const { demoProjects, loadDemo } = await import(demoModule)
          const { prepareExport } = await import(exportModule)
          const result = await prepareExport(demoProjects.panorama, await loadDemo(), new AbortController().signal, () => {})
          if (result?.phase !== 'ready') throw Error(JSON.stringify(result?.issues))
          const link = document.createElement('a')
          link.href = URL.createObjectURL(result.zip)
          link.download = 'panorama-rustore.zip'
          link.click()
          setTimeout(() => URL.revokeObjectURL(link.href), 1000)
        })
        await (await pending).saveAs(path.resolve(evidence, id, 'panorama-rustore.zip'))
      }
    }
  }
})

for (const [id, first] of [['soft-diagonal', 1], ['geometry', 2], ['panorama', 3]] as const) {
  test(`V3 ${id}: обе части телефона обновляются при замене и подгонке`, async ({ page }) => {
    await openTrial(page, id)
    const cards = page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')
    await cards.nth(first - 1).click()
    const pixels = () => Promise.all([first - 1, first].map(index => cards.nth(index).locator('canvas').evaluate(canvas => {
      const { width, height } = canvas
      const data = canvas.getContext('2d')!.getImageData(0, 0, width, height).data
      let sum = 0
      for (let i = 0; i < data.length; i += 29) sum = (Math.imul(sum, 31) + data[i]) | 0
      return sum
    })))
    await expect(cards.nth(first - 1).locator('canvas')).toHaveAttribute('width', '1080', { timeout: 15_000 })
    const before = await pixels()
    await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
    const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
    await fit.getByLabel('Заменить файл').setInputFiles(fixtures[4])
    await fit.getByRole('button', { name: 'Применить', exact: true }).click()
    await expect(async () => {
      const after = await pixels()
      expect(after[0]).not.toBe(before[0])
      expect(after[1]).not.toBe(before[1])
    }).toPass()
    const replaced = await pixels()
    await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
    const source = fit.locator('.fit-source')
    await source.scrollIntoViewIfNeeded()
    const box = (await source.boundingBox())!
    await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.1)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.9, box.y + box.height * 0.8, { steps: 4 })
    await page.mouse.up()
    await fit.getByRole('slider', { name: 'Масштаб' }).press('End')
    await fit.getByRole('slider', { name: 'По горизонтали' }).press('End')
    await fit.getByRole('button', { name: 'Применить', exact: true }).click()
    await expect(async () => {
      const after = await pixels()
      expect(after[0]).not.toBe(replaced[0])
      expect(after[1]).not.toBe(replaced[1])
    }).toPass()
    await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
    const slides = page.getByLabel('Лента скриншотов').locator('.phone-slide canvas')
    await expect(slides.nth(first)).toBeAttached()
    await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
    await download(page, 4, 'png')
  })
}

test('V3 сохраняет назначения примерки и лишний исходник в гостевом черновике', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.getByLabel('Скриншоты для примерки').setInputFiles(fixtures)
  await expect(page.getByText('Загружено · 5 из 10')).toBeVisible()
  await page.getByLabel('Шаблон примерки').selectOption('panorama')
  await page.getByLabel('Кадров в примерке').selectOption('5')
  await page.getByRole('combobox', { name: 'Исходник · 03–04', exact: true }).selectOption({ label: '05-progress.png' })
  await page.locator('.template-card:has(.template-art.panorama)').getByRole('button', { name: 'Открыть в редакторе' }).click()
  const slot = page.getByRole('combobox', { name: 'Кадры 03–04', exact: true })
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(slot.locator('option:checked')).toHaveText('05-progress.png')
  await page.getByRole('tab', { name: 'Исходники' }).click()
  await expect(page.locator('.source-row').filter({ hasText: '03-projects' })).toContainText('Вне серии')
  await page.getByLabel('Цветовая палитра').getByRole('button', { name: 'Альтернативная' }).click()
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(page.getByLabel('Кадров в серии')).toHaveText('5')
  await expect(page.getByLabel('Цветовая палитра').getByRole('button', { name: 'Альтернативная' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(slot.locator('option:checked')).toHaveText('05-progress.png')
  await page.getByRole('tab', { name: 'Исходники' }).click()
  await expect(page.locator('.source-row')).toHaveCount(5)
})

test('Панель серии содержит смену шаблона и ограничивает счётчик кадров', async ({ page }) => {
  await openTrial(page, 'geometry')
  const series = page.locator('.settings-panel details').filter({ hasText: 'Вся серия' })
  await expect(series.getByRole('button', { name: 'Сменить шаблон' })).toBeVisible()
  await expect(page.locator('.editor-toolbar')).not.toContainText('Сменить шаблон')
  const count = series.getByLabel('Кадров в серии')
  const minus = series.getByRole('button', { name: 'Уменьшить количество кадров' })
  const plus = series.getByRole('button', { name: 'Увеличить количество кадров' })
  await expect(series.getByRole('combobox', { name: 'Кадров в серии' })).toHaveCount(0)
  const thumbnail = series.locator('.series-template img')
  await expect.poll(() => thumbnail.evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const url = await thumbnail.getAttribute('src')
  await setSeriesCount(page, 4)
  await minus.click()
  await expect(count).toHaveText('3')
  await expect(minus).toBeDisabled()
  await setSeriesCount(page, 9)
  await plus.click()
  await expect(count).toHaveText('10')
  await expect(plus).toBeDisabled()
  await expect(thumbnail).toHaveAttribute('src', url!)
})
