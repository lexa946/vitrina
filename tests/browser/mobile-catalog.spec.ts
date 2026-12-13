import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'


async function fitsWidth(page: Page, elements: Locator, width: number) {
  expect(await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth, x: scrollX })))
    .toEqual({ viewport: width, document: width, x: 0 })
  expect(await elements.evaluateAll(nodes => nodes.every(node => {
    const { left, right, width } = node.getBoundingClientRect()
    return width > 0 && left >= 0 && right <= innerWidth
  }))).toBe(true)
}

async function capture(page: Page, width: number, name: string) {
  const folder = process.env.SKRINPAK_MOBILE_CATALOG_EVIDENCE
  if (!folder || width !== 390) return
  if (name === 'catalog') {
    await page.locator('.catalog img').evaluateAll(images => Promise.all(images.map(image => (image as HTMLImageElement).decode())))
  }
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: path.join(folder, `${process.env.SKRINPAK_BROWSER ?? 'chromium'}-${name}.png`) })
}

for (const { width, height, columns } of [
  { width: 390, height: 844, columns: 1 },
  { width: 320, height: 844, columns: 1 },
  { width: 1440, height: 1000, columns: 6 },
]) {
  test(`гостевой каталог при ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
    const catalog = page.locator('.catalog')
    const cards = catalog.getByRole('article')
    const first = cards.first()
    const panorama = cards.filter({ has: page.getByRole('heading', { name: 'Панорама экранов' }) })
    await expect(cards).toHaveCount(12)
    await expect(first.getByRole('heading', { name: 'Чистый фокус' })).toBeVisible()
    await expect(panorama.getByRole('heading', { name: 'Панорама экранов' })).toBeVisible()
    await expect(catalog.locator('input[type=file]')).toHaveCount(0)
    expect(await catalog.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(columns)
    await fitsWidth(page, page.locator('.topbar, .catalog article, .catalog article button'), width)
    await capture(page, width, 'catalog-before-upload')

    await panorama.getByRole('button', { name: 'Смотреть шаблон' }).click()
    await expect(page.getByRole('heading', { name: 'Панорама экранов', level: 1 })).toBeVisible()
    await fitsWidth(page, page.getByRole('button', { name: 'Использовать шаблон' }), width)
    await page.getByRole('button', { name: 'Все шаблоны' }).click()
  })
}
