import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'

const fixtures = ['01-today', '02-calendar', '03-projects'].map(name => path.resolve(`assets/punkt-screens/${name}.png`))

async function fitsWidth(page: Page, elements: Locator, width: number) {
  expect(await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, x: scrollX })))
    .toEqual({ viewport: width, document: width, x: 0 })
  expect(await elements.evaluateAll(nodes => nodes.every(node => {
    const { left, right, width } = node.getBoundingClientRect()
    return width > 0 && left >= 0 && right <= innerWidth
  }))).toBe(true)
}

async function capture(page: Page, width: number, name: string) {
  const folder = process.env.VITRINA_MOBILE_CATALOG_EVIDENCE
  if (!folder || width !== 390) return
  await expect.poll(() => page.locator('.catalog .template-card').first().locator('canvas').evaluateAll(nodes =>
    nodes.length > 0 && nodes.every(node => (node as HTMLCanvasElement).getContext('2d')
      ?.getImageData(0, 0, 1, 1).data[3] === 255))).toBe(true)
  if (name === 'catalog-after-upload') {
    await expect.poll(() => page.locator('.trial-sources canvas').evaluateAll(nodes => nodes.filter(node => {
      const canvas = node as HTMLCanvasElement
      return canvas.getContext('2d')?.getImageData(canvas.width >> 1, canvas.height >> 1, 1, 1).data[3] === 255
    }).length), { timeout: 25_000 }).toBe(fixtures.length)
  }
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: path.join(folder, `${process.env.VITRINA_BROWSER ?? 'chromium'}-${name}.png`) })
}

for (const { width, height, columns } of [
  { width: 390, height: 844, columns: 1 },
  { width: 320, height: 844, columns: 1 },
  { width: 1440, height: 1000, columns: 6 },
]) {
  test(`гостевой каталог и примерка при ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
    const catalog = page.locator('.catalog')
    const cards = catalog.getByRole('article')
    const first = cards.first()
    const panorama = cards.filter({ has: page.getByRole('heading', { name: 'Панорама экранов' }) })
    const tryButton = page.getByRole('button', { name: 'Примерить на своих скриншотах' })
    await expect(cards).toHaveCount(12)
    await expect(first.getByRole('heading', { name: 'Чистый фокус' })).toBeVisible()
    await expect(panorama.getByRole('heading', { name: 'Панорама экранов' })).toBeVisible()
    await expect(tryButton).toBeInViewport({ ratio: 1 })
    expect(await catalog.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(columns)
    await fitsWidth(page, page.locator('.topbar, .trial-controls, .trial-controls button:visible, .catalog article, .catalog article button'), width)
    await capture(page, width, 'catalog-before-upload')

    await panorama.getByRole('button', { name: 'Смотреть шаблон' }).click()
    await expect(page.getByRole('heading', { name: 'Панорама экранов', level: 1 })).toBeVisible()
    await fitsWidth(page, page.getByRole('button', { name: 'Использовать шаблон' }), width)
    await page.getByRole('button', { name: 'Все шаблоны' }).click()

    const chooser = page.waitForEvent('filechooser')
    await tryButton.click()
    const inputs = await Promise.all(fixtures.map(async (file, index) => ({
      name: `very-long-release-catalog-source-with-common-prefix-number-${index + 1}.png`,
      mimeType: 'image/png', buffer: await readFile(file),
    })))
    await (await chooser).setFiles(inputs)
    await expect(page.getByText('Загружено · 3 из 10')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Заменить исходники' })).toBeInViewport({ ratio: 1 })
    await page.getByLabel('Шаблон примерки').selectOption('panorama')
    await fitsWidth(page, page.locator('.trial-preview, .trial-preview select, .trial-controls button:visible, .catalog article, .catalog article button'), width)
    await page.evaluate(() => window.scrollTo(0, 0))
    await capture(page, width, 'catalog-after-upload')
    const action = panorama.getByRole('button', { name: 'Открыть в редакторе' })
    await action.scrollIntoViewIfNeeded()
    await expect(action).toBeInViewport({ ratio: 1 })
    await expect(panorama.getByRole('heading')).toHaveText('Панорама экранов')
    await action.click()
    await expect(page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')).toHaveCount(4)
    await expect(page.locator('.editor-toolbar')).toContainText('Панорама экранов')
    await fitsWidth(page, page.locator('.editor-toolbar'), width)
  })
}
