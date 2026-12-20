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

test('на телефоне под кадрами всех шаблонов только номера, кадр можно увеличить', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Создать серию', exact: true }).click()
  const cards = page.locator('.catalog article')
  await expect(cards).toHaveCount(12)
  for (let i = 0; i < 12; i++) {
    await cards.nth(i).getByRole('button', { name: 'Смотреть шаблон' }).click()
    const captions = page.locator('.template-board figcaption')
    await expect(captions.first()).toBeVisible()
    const numbers = Array.from({ length: await captions.count() }, (_, index) => String(index + 1).padStart(2, '0'))
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(captions).toHaveText(numbers, { useInnerText: true })
      expect(await captions.evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth))).toBe(true)
    }
    const first = page.getByRole('button', { name: 'Увеличить кадр 01' })
    await first.click()
    const dialog = page.getByRole('dialog', { name: 'Кадр 01' })
    await expect(dialog.locator('img:not(.cabinet-icon)')).toHaveAttribute('src', (await first.locator('img').getAttribute('src'))!)
    await dialog.getByRole('button', { name: 'Закрыть' }).click()
    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(captions.first().locator('span')).toBeVisible()
    await page.getByRole('button', { name: 'Назад', exact: true }).click()
    await page.setViewportSize({ width: 390, height: 844 })
  }
})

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
  { width: 1200, height: 900, columns: 3 },
  { width: 1440, height: 1000, columns: 3 },
  { width: 1920, height: 1080, columns: 3 },
]) {
  test(`гостевой каталог при ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await expect(page.locator('.topbar nav')).toHaveCount(0)
    await page.getByRole('button', { name: 'Создать серию', exact: true }).click()
    await expect(page.locator('.topbar nav')).toHaveCount(0)
    const catalog = page.locator('.catalog')
    const cards = catalog.getByRole('article')
    const first = cards.first()
    const panorama = cards.filter({ has: page.getByRole('heading', { name: 'Амфитеатр' }) })
    await expect(cards).toHaveCount(12)
    await expect(catalog.locator('.template-card.is-locked')).toHaveCount(9)
    await expect(first.getByRole('heading', { name: 'Чистый фокус' })).toBeVisible()
    await expect(panorama.getByRole('heading', { name: 'Амфитеатр' })).toBeVisible()
    await expect(catalog.locator('input[type=file]')).toHaveCount(0)
    expect(await catalog.evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(columns)
    await fitsWidth(page, page.locator('.topbar, .catalog article, .catalog article button'), width)
    await capture(page, width, 'catalog-before-upload')

    await panorama.getByRole('button', { name: 'Смотреть шаблон' }).click()
    await expect(page.getByRole('heading', { name: 'Амфитеатр', level: 1 })).toBeVisible()
    const pro = page.getByRole('link', { name: 'Доступно с PRO' })
    await expect(pro).toHaveAttribute('href', '/pricing')
    await expect(page.getByRole('button', { name: 'Использовать шаблон' })).toHaveCount(0)
    await fitsWidth(page, pro, width)
    await page.locator('.topbar').getByRole('button', { name: 'Назад', exact: true }).click()
    await expect(catalog).toBeVisible()
  })
}

test('Назад из загрузки сохраняет файлы при смене шаблона и возвращает домой из каталога', async ({ page }) => {
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const choose = async (name: string) => {
    await page.getByRole('article').filter({ hasText: name }).getByRole('button').click()
    await button('Использовать шаблон').click()
    await expect(page.locator('.upload .eyebrow')).toHaveText(name)
  }
  await button('Создать серию').click()
  await choose('Чистый фокус')
  await button('Назад').click()
  await choose('Сдвиг')
  await button('Назад').click()
  await button('Назад').click()
  await expect(button('Создать серию')).toBeVisible()
  await button('Создать серию').click()
  await choose('Чистый фокус')
  await page.locator('input[type=file]').setInputFiles(path.resolve('assets/punkt-screens/01-today.png'))
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await button('Назад').click()
  await page.setViewportSize({ width: 320, height: 740 })
  await fitsWidth(page, page.locator('.topbar, .wizard-back'), 320)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await choose('Сдвиг')
  await expect(page.locator('.filename')).toHaveText('01-today.png')
  await button('Назад').click()
  await button('Назад').click()
  await button('Продолжить черновик').click()
  await expect(page.locator('.upload .eyebrow')).toHaveText('Сдвиг')
  await expect(page.locator('.filename')).toHaveText('01-today.png')
})
