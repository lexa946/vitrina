import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Card } from '../../src/cabinet/api'

const demo = path.resolve('cabinet-handoff/demo')
const evidence = process.env.VITRINA_CABINET_VISUAL

async function screenshot(page: Page, name: string) {
  if (!evidence) return
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: path.join(evidence, name + '.png'), animations: 'disabled' })
}

async function expectRendered(canvases: Locator, count: number) {
  await expect.poll(() => canvases.evaluateAll(elements => elements.filter(element => {
    const canvas = element as HTMLCanvasElement
    const context = canvas.getContext('2d')
    return context?.getImageData(0, 0, 1, 1).data[3] === 255
  }).length)).toBe(count)
}

async function login(page: Page) {
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Витрину' })
  await form.getByLabel('Email').fill(`anna@demo-${randomUUID().slice(0, 8)}.test`)
  await form.getByRole('button', { name: 'Получить код' }).click()
  const code = form.getByLabel('ТЕСТОВЫЙ код')
  await expect(code).toHaveText(/^\d{6}$/)
  await form.getByLabel('Одноразовый код').fill((await code.textContent())!)
  await form.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
}

test('экран нового проекта показывает пять шаблонов и возвращает в список', async ({ page }) => {
  await page.goto('/')
  await login(page)
  await page.getByRole('button', { name: 'Новый проект' }).click()
  const setup = page.getByRole('main', { name: 'Новый проект' })
  await expect(setup.getByLabel('Название проекта')).toBeEmpty()
  await setup.getByLabel('Название проекта').fill('Пункт — январский релиз')
  await expectRendered(setup.locator('.template-art canvas'), 15)
  await setup.getByRole('heading', { name: 'Новый проект' }).click()
  await screenshot(page, '14-project-new')
  await page.setViewportSize({ width: 1280, height: 1000 })
  const art = await setup.locator('.template-art.detail').boundingBox()
  expect(art).not.toBeNull()
  await page.mouse.click(art!.x + art!.width / 2, art!.y + art!.height / 2)
  await expect(setup.getByRole('radio', { name: 'Крупный план' })).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280)
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByText('У вас пока нет проектов')).toBeVisible()
  await page.getByRole('button', { name: 'Выбрать шаблон' }).click()
  await page.locator('.template-card').filter({ hasText: 'Крупный план' }).getByRole('button').click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await expect(setup.getByRole('radio', { name: 'Крупный план' })).toBeChecked()
})

test('эталонная сетка, меню и диалоги при 1440 и 1280 px', async ({ page }) => {
  const fixture: { name: string; template: Card['template']['id']; status: Card['status'];
    frameCount: number; modifiedAt: string; cover: string | null }[] =
    JSON.parse(await readFile(path.join(demo, 'projects.json'), 'utf8'))
  const projects = fixture.map((item, index): Card => ({
    projectId: `demo-${index}`, revision: 1, renderRevision: 1, updatedAt: item.modifiedAt + 'T12:00:00Z',
    projectName: item.name, template: { id: item.template, version: 1 }, frameCount: item.frameCount,
    status: item.status, thumbnailUrl: item.cover ? `/api/v1/demo-covers/${index}` : null, deletionPending: false,
  }))
  let state: 'empty' | 'error' | 'demo' = 'empty'
  await page.route('**/api/v1/projects', route => {
    if (route.request().method() !== 'GET') return route.continue()
    if (state === 'error') return route.fulfill({ status: 503, json: { code: 'ServiceUnavailable' } })
    return route.fulfill({ json: { projects: state === 'empty' ? [] : projects, nextCursor: null } })
  })
  await page.route('**/api/v1/demo-covers/*', route =>
    route.fulfill({ path: path.join(demo, fixture[Number(new URL(route.request().url()).pathname.split('/').pop())].cover!) }))
  await page.goto('/')
  await login(page)
  await expect(page.getByText('У вас пока нет проектов')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Новый проект' })).toBeEnabled()
  await screenshot(page, '08-projects-empty')
  state = 'error'
  await page.reload()
  await expect(page.getByText('Не удалось загрузить проекты')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Новый проект' })).toBeEnabled()
  await screenshot(page, '08-projects-error')
  state = 'demo'
  await page.getByRole('button', { name: 'Повторить' }).click()
  const cards = page.locator('.cabinet-card')
  await expect(cards).toHaveCount(4)
  await expect(page.locator('.cabinet-thumb.has-cover > img')).toHaveCount(3)
  await page.locator('.cabinet-thumb.has-cover > img').evaluateAll(images =>
    Promise.all(images.map(image => (image as HTMLImageElement).decode())))
  const boxes = await Promise.all((await cards.all()).map(card => card.boundingBox()))
  const cover = await cards.first().locator('.cabinet-thumb > img').boundingBox()
  expect(boxes[0]!.x).toBeCloseTo(64, 0)
  expect(boxes[0]!.y).toBeCloseTo(314, -1)
  expect(boxes[1]!.x - boxes[0]!.x - boxes[0]!.width).toBeCloseTo(18)
  expect(new Set(boxes.map(box => box!.height)).size).toBe(1)
  expect(boxes[0]!.height).toBeCloseTo(488, -1)
  expect(cover!.width).toBeCloseTo(156.375, 0)
  expect(cover!.height).toBe(278)
  await expect(cards.last().locator('.cabinet-thumb')).toHaveCSS('background-color', 'rgb(237, 241, 233)')
  const first = cards.first().locator('summary')
  await first.click()
  await screenshot(page, '08-projects')
  await cards.first().getByRole('button', { name: 'Дублировать' }).click()
  await screenshot(page, '09-project-duplicate')
  await page.getByRole('button', { name: 'Отмена' }).click()
  await first.click()
  await cards.first().getByRole('button', { name: 'Удалить' }).click()
  await screenshot(page, '10-project-delete')
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 1280, height: 1000 })
  projects[3].projectName = 'Полка — зимняя серия с длинным названием для следующего релиза'
  await page.reload()
  const last = cards.last().locator('summary')
  await expect(cards.last().getByRole('heading')).toHaveText(projects[3].projectName)
  await cards.last().getByRole('button', { name: 'Продолжить загрузку' }).focus()
  await page.keyboard.press('Tab')
  await expect(last).toBeFocused()
  expect(await last.evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid')
  await page.keyboard.press('Enter')
  const menu = await cards.last().locator('.project-menu > div').boundingBox()
  expect(menu!.x + menu!.width).toBeLessThan(1280)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280)
  await screenshot(page, '08-projects-1280')
  await cards.last().getByRole('button', { name: 'Переименовать' }).click()
  await expect(page.getByLabel('Название проекта')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280)
  await screenshot(page, '09-project-rename-1280')
  await page.keyboard.press('Escape')
  await last.click()
  await cards.last().getByRole('button', { name: 'Удалить' }).click()
  const dialog = page.getByRole('dialog')
  const dialogBox = await dialog.boundingBox()
  expect(dialogBox!.x + dialogBox!.width).toBeLessThan(1280)
  await expect(dialog.getByRole('button', { name: 'Удалить' })).toBeInViewport()
})

test('перенос, загрузка и три состояния сохранения на реальном кабинете', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Загрузить скриншоты' }).click()
  const folder = path.join(demo, 'punkt-screens')
  await page.locator('input[type=file]').setInputFiles((await readdir(folder)).sort().map(name => path.join(folder, name)))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByLabel('Имя приложения').fill('Пункт')
  const titles = ['День под\nконтролем', 'Планы как\nна ладони', 'Всё по\nпроектам', 'Время для\nфокуса', 'Видно, как\nвы растёте']
  for (const [index, title] of titles.entries()) {
    await page.getByRole('option').nth(index).click()
    await page.getByLabel('Заголовок кадра').fill(title)
  }
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.getByRole('button', { name: 'Витрина, главная' }).click()
  await login(page)
  const transfer = page.getByRole('dialog', { name: 'Найден локальный черновик' })
  await expectRendered(transfer.locator('.import-summary canvas'), 1)
  await expect(page.locator('.cabinet-blank')).toContainText('У вас пока нет проектов')
  await screenshot(page, '11-import-local-draft')
  await page.route('**/api/v1/uploads/*/content', route => route.abort('failed'))
  await transfer.getByRole('button', { name: 'Сохранить в кабинете' }).click()
  await expect(transfer.getByText('Не удалось перенести')).toBeVisible({ timeout: 20_000 })
  await expect(transfer.locator('.import-summary canvas')).toBeVisible()
  await screenshot(page, '11-import-local-draft-error')
  await page.unroute('**/api/v1/uploads/*/content')
  await transfer.getByRole('button', { name: 'Повторить' }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 25_000 })
  await page.getByRole('option').nth(1).click()
  await expectRendered(page.locator('.editor-strip canvas'), 5)
  await screenshot(page, '12-editor-from-projects')

  let release!: () => void
  const blocked = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v1/projects/*/head', async route => {
    await blocked
    await route.abort('failed')
  })
  await page.getByLabel('Заголовок кадра').fill('Планы как\nна ладони!')
  try {
    await expect(page.locator('.cabinet-saving-spinner')).toBeVisible({ timeout: 15_000 })
    await screenshot(page, '12-editor-saving')
  } finally { release() }
  await expect(page.getByText('Не удалось сохранить', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Планы как\nна ладони!')
  await screenshot(page, '12-editor-save-error')
  await page.unroute('**/api/v1/projects/*/head')
  await page.locator('.cabinet-editor-header').getByRole('button', { name: 'Повторить' }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.locator('.cabinet-thumb img')).toBeVisible()
  await page.getByRole('button', { name: 'Новый проект' }).click()
  const setup = page.getByRole('main', { name: 'Новый проект' })
  const detail = setup.getByRole('radio', { name: 'Крупный план' })
  await detail.focus()
  await page.keyboard.press('Space')
  await expect(detail).toBeChecked()
  await setup.getByLabel('Название проекта').fill('Полка — зимняя серия')
  await setup.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await page.getByRole('button', { name: 'Продолжить загрузку' }).click()
  await expect(page.getByRole('button', { name: 'Продолжить', exact: true })).toBeDisabled()
  await screenshot(page, '13-upload-from-projects')
})
