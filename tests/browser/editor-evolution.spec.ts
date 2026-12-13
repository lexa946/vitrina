import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { delayImport } from '../delayed-import'

const fixtures = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))
const evidence = process.env.SKRINPAK_EDITOR_EVIDENCE

async function drawCrop(page: Page, source: ReturnType<Page['locator']>, width: number, height: number, left = 0, top = 0) {
  await source.scrollIntoViewIfNeeded()
  const box = (await source.boundingBox())!
  await page.mouse.move(box.x + left * box.width + 0.5, box.y + top * box.height + 0.5)
  await page.mouse.down()
  await page.mouse.move(box.x + (left + width) * box.width - 0.5, box.y + (top + height) * box.height - 0.5, { steps: 4 })
  await page.mouse.up()
}

async function expectCrop(source: ReturnType<Page['locator']>, expected: number[]) {
  const values = await source.locator('.fit-outline').evaluate(node => {
    const { left, top, width, height } = (node as HTMLElement).style
    return [left, top, width, height].map(parseFloat)
  })
  values.forEach((value, i) => expect(Math.abs(value - expected[i])).toBeLessThan(1.5))
}

async function capture(page: Page, name: string) {
  if (!evidence) return
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: path.join(evidence, name + '.png') })
}

async function switchTo(page: Page, id: string, apply = true) {
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  const dialog = page.getByRole('dialog', { name: 'Сменить шаблон' })
  await dialog.getByLabel('Выбранный шаблон').selectOption(id)
  await expect(dialog.locator('section').last().locator('canvas').first()).toBeVisible()
  if (id === 'detail' && !apply && evidence) {
    const count = await page.locator('.switch-dialog .comparison-strip figure').count()
    await rendered(page, '.switch-dialog .comparison-strip canvas', count)
    await capture(page, '16-template-switch')
  }
  await dialog.getByRole('button', { name: apply ? 'Применить шаблон' : 'Закрыть' }).click()
}

async function rendered(page: Page, selector: string, count: number) {
  await expect.poll(() => page.locator(selector).evaluateAll(items => items.filter(element => {
    const canvas = element as HTMLCanvasElement
    return canvas.getContext('2d')?.getImageData(0, 0, 1, 1).data[3] === 255
  }).length)).toBe(count)
}

async function packageSeries(page: Page, format: string, total: number) {
  await page.getByRole('button', { name: format.toUpperCase(), exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  const bytes = await readFile((await (await download).path())!)
  const images = unzipSync(bytes)
  expect(Object.keys(images)).toEqual(Array.from({ length: total }, (_, i) =>
    `${String(i + 1).padStart(2, '0')}-frame.${format}`))
  for (const data of Object.values(images)) expect(data.byteLength).toBeLessThanOrEqual(3_000_000)
  return { bytes, images }
}

test('примерка, отмена смены, подгонка, история и предупреждения в гостевом редакторе', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон' }).click()
  await expect(page.locator('.catalog img')).toHaveCount(12)
  await capture(page, '15-template-try-empty')
  for (const [id, name] of [['frameless', '19-template-frameless'], ['title-bottom', '20-template-title-bottom']]) {
    await page.locator(`.template-card:has(.template-art.${id})`).getByRole('button').click()
    await expect(page.locator('.template-board img.frame-picture')).toHaveCount(5)
    await capture(page, name)
    await page.getByRole('button', { name: /Все шаблоны/ }).click()
  }
  await page.getByLabel('Скриншоты для примерки').setInputFiles([...fixtures.slice(0, 4), fixtures[0]])
  await expect(page.getByText('Загружено · 5 из 10')).toBeVisible()
  await rendered(page, '.catalog canvas, .trial-preview canvas', 17)
  await capture(page, '15-template-try-loaded')
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Заменить исходники' }).click(),
  ])
  await chooser.setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('broken') })
  await expect(page.getByRole('alert').getByText(/broken\.png/)).toBeVisible()
  await expect(page.getByText('Загружено · 5 из 10')).toBeVisible()
  await page.locator('.template-card:has(.template-art.offset)').getByRole('button', { name: 'Открыть в редакторе' }).click()
  await expect(page.getByRole('option')).toHaveCount(5)
  await page.getByLabel('Заголовок кадра').fill('Сохранённый заголовок')
  await page.getByLabel('Боковая подпись').fill('Подпись сохранится')
  await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await expect(fit.getByText('Координаты обрезки')).toHaveCount(0)
  await drawCrop(page, fit.locator('.fit-source'), 0.7, 0.65, 0.1, 0.1)
  await expectCrop(fit.locator('.fit-source'), [10, 10, 70, 65])
  await fit.getByLabel('Масштаб', { exact: true }).press('End')
  await rendered(page, '.fit-result canvas', 1)
  await capture(page, '17-fit-screenshot')
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  await expectCrop(fit.locator('.fit-source'), [10, 10, 70, 65])
  await fit.getByRole('button', { name: 'Закрыть' }).click()
  await expect(page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ })).toBeVisible()
  await capture(page, '17-fit-screenshot-applied')
  await switchTo(page, 'detail', false)
  await expect(page.getByLabel('Боковая подпись')).toHaveValue('Подпись сохранится')
  await switchTo(page, 'frameless')
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Сохранённый заголовок')
  await expect(page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ })).toBeVisible()
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(page.getByLabel('Боковая подпись')).toHaveValue('Подпись сохранится')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(page.getByLabel('Боковая подпись')).toHaveCount(0)
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  await expectCrop(fit.locator('.fit-source'), [10, 10, 70, 65])
  await expect(fit.getByLabel('Масштаб', { exact: true })).toHaveValue('1')
  await fit.getByRole('button', { name: 'Закрыть' }).click()
  await switchTo(page, 'offset')
  await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  await expect(fit.getByLabel('Масштаб', { exact: true })).toHaveValue('3')
  await fit.getByRole('button', { name: 'Закрыть' }).click()
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const warnings = page.getByRole('region', { name: 'Предупреждения' })
  await expect(warnings.getByText(/Повтор исходника/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Скачать ZIP' })).toBeEnabled()
  await capture(page, '18-export-warnings')
  await warnings.getByRole('button', { name: 'Перейти к кадру' }).last().click()
  await expect(page.getByRole('option').nth(4)).toHaveAttribute('aria-selected', 'true')
})

test('примерка добавляет валидные файлы до лимита, сохраняет набор при ошибке замены и отменяет импорт при сбросе', async ({ page }) => {
  const delayed = await delayImport(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон' }).click()
  const trial = page.locator('.trial-controls')
  const input = page.getByLabel('Скриншоты для примерки')
  const broken = { name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('broken') }
  await input.setInputFiles([...fixtures, ...fixtures.slice(0, 4)])
  await expect(trial.getByText('Загружено · 9 из 10')).toBeVisible()
  const frames = await Promise.all(fixtures.slice(0, 2).map(async (path, index) => ({
    name: `added-${index}.png`, mimeType: 'image/png', buffer: await readFile(path),
  })))
  const [add] = await Promise.all([page.waitForEvent('filechooser'), trial.getByRole('button', { name: 'Добавить' }).click()])
  await add.setFiles([broken, ...frames])
  await expect(trial.getByText('Загружено · 10 из 10')).toBeVisible()
  await expect(trial.getByRole('button', { name: 'Добавить' })).toBeDisabled()
  await expect(trial.getByLabel('added-0.png')).toBeVisible()
  await expect(page.getByRole('alert').getByText(/broken\.png/)).toBeVisible()
  await expect(page.getByRole('alert').getByText(/added-1\.png.*максимум 10/)).toBeVisible()
  const [replace] = await Promise.all([
    page.waitForEvent('filechooser'), trial.getByRole('button', { name: 'Заменить исходники' }).click(),
  ])
  await replace.setFiles([frames[1], broken])
  await expect(page.getByRole('alert').getByText(/broken\.png/)).toBeVisible()
  await expect(trial.getByText('Загружено · 10 из 10')).toBeVisible()
  await expect(trial.getByLabel('added-0.png')).toBeVisible()

  await delayed.hold()
  const [pending] = await Promise.all([
    page.waitForEvent('filechooser'), trial.getByRole('button', { name: 'Заменить исходники' }).click(),
  ])
  await pending.setFiles([frames[1]])
  await delayed.waiting()
  await trial.getByRole('button', { name: 'Сбросить примерку' }).click()
  await delayed.release()
  await input.setInputFiles([frames[0]])
  await expect(trial.getByText('Загружено · 1 из 10')).toBeVisible()
  await expect(trial.getByLabel('added-0.png')).toBeVisible()
  await expect(trial.getByLabel('added-1.png')).toHaveCount(0)
})

test('кадры редактора остаются видимыми при быстром переключении', async ({ page }) => {
  await page.addInitScript(() => {
    class SelectionWorker extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', event => {
          const dataset = document.documentElement.dataset
          if (!dataset.holdEditorRender || !event.data.output?.bitmap) return
          event.stopImmediatePropagation()
          dataset.editorRenderWaiting = 'true'
          window.addEventListener('acceptance:release-editor-render', () => {
            delete dataset.holdEditorRender
            this.dispatchEvent(new MessageEvent('message', { data: event.data }))
          }, { once: true })
        })
      }
    }
    window.Worker = SelectionWorker
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Загрузить скриншоты' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures.slice(0, 3))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  const cards = page.getByRole('option')
  const frames = '.editor-frame canvas'
  await rendered(page, frames, 3)
  await page.evaluate(() => { document.documentElement.dataset.holdEditorRender = 'true' })
  await cards.nth(1).click()
  await expect(page.locator('html')).toHaveAttribute('data-editor-render-waiting', 'true')
  await cards.nth(2).click()
  await expect(cards.nth(2)).toHaveAttribute('aria-selected', 'true')
  await rendered(page, frames, 3)
  await page.evaluate(() => window.dispatchEvent(new Event('acceptance:release-editor-render')))
  await expect(cards.nth(2).locator('canvas')).toHaveAttribute('width', '1080')
  await expect(cards.first().locator('canvas')).toHaveAttribute('width', '270')
})

for (const { axis, width, height, left, top } of [
  { axis: 'ширину', width: '100', height: '90', left: '0', top: '5' },
  { axis: 'высоту', width: '90', height: '100', left: '5', top: '0' },
]) {
  test(`Alt-перетаскивание сохраняет размеры рамки на всю ${axis}`, async ({ page }) => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Загрузить скриншоты', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
    await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures.slice(0, 3))
    await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
    await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
    const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
    const source = fit.locator('.fit-source')
    await drawCrop(page, source, Number(width) / 100, Number(height) / 100, Number(left) / 100, Number(top) / 100)
    await source.scrollIntoViewIfNeeded()
    const box = (await source.boundingBox())!
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.keyboard.down('Alt')
    try {
      await page.mouse.down()
      await page.mouse.move(x + box.width * 0.2, y + box.height * 0.2, { steps: 4 })
      await page.mouse.up()
    } finally { await page.keyboard.up('Alt') }

    const expectedLeft = width === '100' ? '0' : '10'
    const expectedTop = height === '100' ? '0' : '10'
    await expectCrop(source, [expectedLeft, expectedTop, width, height].map(Number))
    await fit.getByRole('button', { name: 'Применить', exact: true }).click()
    await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
    await expectCrop(source, [expectedLeft, expectedTop, width, height].map(Number))
  })
}

test('живое превью подгонки остаётся видимым между обновлениями ползунка', async ({ page }) => {
  await page.addInitScript(() => {
    class FitWorker extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', event => {
          if (event.data.id !== this.held) return
          event.stopImmediatePropagation()
          this.held = undefined
          document.documentElement.dataset.fitWaiting = 'true'
          window.addEventListener('acceptance:release-fit', () => {
            this.dispatchEvent(new MessageEvent('message', { data: event.data }))
          }, { once: true })
        })
      }

      held?: number

      postMessage(message: { id: number; task: string; input?: { target?: { frame: { fit?: {
        placements?: Record<string, { zoom: number }>
      } } } } }) {
        const zoom = message.input?.target?.frame.fit?.placements?.['clean@1']?.zoom
        if (message.task === 'render' && zoom) {
          const dataset = document.documentElement.dataset
          if (!dataset.fitRequests) this.held = message.id
          dataset.fitRequests = [dataset.fitRequests, zoom].filter(Boolean).join(',')
        }
        super.postMessage(message)
      }
    }
    window.Worker = FitWorker
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Загрузить скриншоты' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures.slice(0, 3))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.locator('.source-row.chosen').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  await rendered(page, '.fit-result canvas', 1)
  const picture = page.locator('.fit-result canvas')
  const fingerprint = () => picture.evaluate((canvas: HTMLCanvasElement) =>
    [...canvas.getContext('2d')!.getImageData(80, 190, 96, 120).data].reduce((hash, pixel) => Math.imul(hash, 31) + pixel | 0, 1))
  const previous = await fingerprint()
  const zoom = page.getByRole('slider', { name: 'Масштаб' })
  const root = page.locator('html')
  await zoom.press('ArrowRight')
  await expect(root).toHaveAttribute('data-fit-waiting', 'true')
  await zoom.press('ArrowRight')
  await zoom.press('End')
  await expect(root).toHaveAttribute('data-fit-requests', '1.01')
  expect(await fingerprint()).toBe(previous)
  await page.evaluate(() => window.dispatchEvent(new Event('acceptance:release-fit')))
  await expect(root).toHaveAttribute('data-fit-requests', '1.01,3')
  await expect.poll(fingerprint).not.toBe(previous)
})

test('пять шаблонов кодируют серии из 3, 5 и 10 кадров', async ({ page }) => {
  test.setTimeout(180_000)
  if (evidence) await mkdir(evidence, { recursive: true })
  await page.goto('/')
  await page.getByRole('button', { name: 'Загрузить скриншоты' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  const input = page.getByLabel('Исходные скриншоты')
  await input.setInputFiles(fixtures.slice(0, 3))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByLabel('Имя приложения').fill('Пункт')
  await page.getByLabel('Заголовок кадра').fill('День под\nконтролем')
  const ids = ['clean', 'offset', 'detail', 'frameless', 'title-bottom']
  let current = 'clean'
  for (const total of [3, 5, 10]) {
    if (total > 3) {
      await input.setInputFiles(total === 5 ? fixtures.slice(3) : fixtures)
      await expect(page.getByRole('option')).toHaveCount(total)
    }
    for (const id of ids) {
      if (id !== current) await switchTo(page, id)
      current = id
      await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
      await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
      for (const format of ['png', 'jpg']) {
        const { bytes, images } = await packageSeries(page, format, total)
        if (evidence && total === 5 && (id === 'frameless' || id === 'title-bottom')) {
          await writeFile(path.join(evidence, `${id}.${format}.zip`), bytes)
          await writeFile(path.join(evidence, `${id}-01-frame.${format}`), images[`01-frame.${format}`])
        }
      }
      await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
      await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
    }
  }
})
