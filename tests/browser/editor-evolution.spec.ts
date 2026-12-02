import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'

const fixtures = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))
const evidence = process.env.VITRINA_EDITOR_EVIDENCE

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
  await dialog.getByRole('button', { name: apply ? 'Применить шаблон' : 'Отмена' }).click()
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
  await rendered(page, '.catalog canvas', 15)
  await capture(page, '15-template-try-empty')
  for (const [id, name] of [['frameless', '19-template-frameless'], ['title-bottom', '20-template-title-bottom']]) {
    await page.locator(`.template-card:has(.template-art.${id})`).getByRole('button').click()
    await rendered(page, '.template-board canvas', 5)
    await capture(page, name)
    await page.getByRole('button', { name: /Все шаблоны/ }).click()
  }
  await page.getByLabel('Скриншоты для примерки').setInputFiles([...fixtures.slice(0, 4), fixtures[0]])
  await expect(page.getByText('Загружено · 5 из 10')).toBeVisible()
  await rendered(page, '.catalog canvas, .trial-preview canvas', 10)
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
  await page.getByRole('button', { name: 'Подогнать скриншот' }).click()
  const fit = page.getByRole('dialog', { name: 'Подгонка скриншота' })
  await fit.getByText('Координаты обрезки').click()
  await fit.getByLabel('Ширина, %').fill('80')
  await fit.getByLabel('Высота, %').fill('75')
  await fit.getByLabel('Масштаб', { exact: true }).press('End')
  await rendered(page, '.fit-result canvas', 1)
  await capture(page, '17-fit-screenshot')
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Изменить подгонку' })).toBeVisible()
  await capture(page, '17-fit-screenshot-applied')
  await switchTo(page, 'detail', false)
  await expect(page.getByLabel('Боковая подпись')).toHaveValue('Подпись сохранится')
  await switchTo(page, 'frameless')
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Сохранённый заголовок')
  await expect(page.getByRole('button', { name: 'Изменить подгонку' })).toBeVisible()
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(page.getByLabel('Боковая подпись')).toHaveValue('Подпись сохранится')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(page.getByLabel('Боковая подпись')).toHaveCount(0)
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await page.getByRole('button', { name: 'Изменить подгонку' }).click()
  await fit.getByText('Координаты обрезки').click()
  await expect(fit.getByLabel('Ширина, %')).toHaveValue('80')
  await expect(fit.getByLabel('Масштаб', { exact: true })).toHaveValue('1')
  await fit.getByRole('button', { name: 'Отмена' }).click()
  await switchTo(page, 'offset')
  await page.getByRole('button', { name: 'Изменить подгонку' }).click()
  await expect(fit.getByLabel('Масштаб', { exact: true })).toHaveValue('3')
  await fit.getByRole('button', { name: 'Отмена' }).click()
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const warnings = page.getByRole('region', { name: 'Предупреждения' })
  await expect(warnings.getByText(/Повтор исходника/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Скачать ZIP' })).toBeEnabled()
  await capture(page, '18-export-warnings')
  await warnings.getByRole('button', { name: 'Перейти к кадру' }).last().click()
  await expect(page.getByRole('option').nth(4)).toHaveAttribute('aria-selected', 'true')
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
