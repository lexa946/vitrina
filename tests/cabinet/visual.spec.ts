import { provisionPro } from './pro-account'
import { startGuestSeries } from '../guest-series'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Card } from '../../src/cabinet/api'

const demo = path.resolve('tests/fixtures/cabinet')
const evidence = process.env.SKRINPAK_CABINET_VISUAL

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

async function login(page: Page, pro = false) {
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const form = page.getByRole('dialog', { name: /^(Введите email|Введите код из письма)$/ })
  const email = `anna@demo-${randomUUID().slice(0, 8)}.test`
  if (pro) await provisionPro(email)
  await form.getByLabel('Email').fill(email)
  await form.getByRole('button', { name: 'Получить код' }).click()
  const code = form.getByLabel('ТЕСТОВЫЙ код')
  await expect(code).toHaveText(/^\d{6}$/)
  await form.getByLabel('Одноразовый код').fill((await code.textContent())!)
  await expect(page.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
}

test('карточка пустого кабинета открывает создание, а после отмены возвращает клавиатурный фокус', async ({ page }) => {
  await page.goto('/')
  await login(page)
  const create = page.getByRole('button', { name: 'Новый проект', exact: true })
  await expect(page.locator('header').getByRole('button', { name: 'Новый проект' })).toHaveCount(0)
  await expect(page.getByText('У вас пока нет проектов. Создайте первый, чтобы сохранить серию.')).toBeVisible()
  expect((await create.boundingBox())!.width).toBeCloseTo(248, 0)
  await screenshot(page, '27-projects-create-card-empty')
  await page.locator('header summary').focus()
  await page.keyboard.press('Tab')
  await expect(create).toBeFocused()
  await expect(create).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  const setup = page.getByRole('main', { name: 'Новый проект' })
  await expect(setup.getByLabel('Название проекта')).toBeEmpty()
  await setup.getByLabel('Название проекта').fill('Пункт — январский релиз')
  await expect(setup.locator('.template-art img')).toHaveCount(12)
  await setup.getByRole('heading', { name: 'Новый проект' }).click()
  await screenshot(page, '14-project-new')
  await page.setViewportSize({ width: 1280, height: 1000 })
  const detail = setup.locator('.template-art.detail')
  await detail.scrollIntoViewIfNeeded()
  await expect(detail).toBeInViewport({ ratio: 1 })
  const art = (await detail.boundingBox())!
  await page.mouse.click(art.x + art.width / 2, art.y + art.height / 2)
  await expect(setup.getByRole('radio', { name: 'Крупный план' })).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280)
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByText('У вас пока нет проектов')).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveCount(0)
  await expect(create).toBeFocused()
  await page.setViewportSize({ width: 390, height: 900 })
  expect((await create.boundingBox())!.width).toBeCloseTo(342, 0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.keyboard.press('Space')
  await expect(setup).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 1000 })
  await setup.getByRole('radio', { name: 'Крупный план' }).focus()
  await page.keyboard.press('Space')
  await expect(setup.getByRole('radio', { name: 'Крупный план' })).toBeChecked()
})

for (const hosted of [false, true]) {
  test(`мобильная загрузка — ${hosted ? 'кабинет' : 'гость'}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    if (hosted) {
      await login(page)
      await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
      await page.getByLabel('Название проекта').fill('Мобильная серия')
      await page.getByRole('button', { name: 'Создать проект', exact: true }).click()
    } else await startGuestSeries(page)

    const upload = page.locator('.upload')
    const next = upload.getByRole('button', { name: 'Продолжить' })
    await expect(next).toBeVisible()
    for (const count of [0, 3]) {
      if (count) {
        await page.locator('input[type=file]').setInputFiles(
          ['01-today', '02-calendar', '03-projects'].map(name => path.resolve(`assets/punkt-screens/${name}.png`)))
        await expect(upload.locator('.upload-card')).toHaveCount(count)
        await expect(next).toBeEnabled()
      }
      for (const width of [1920, 768, 320, 390]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        expect(await page.locator('.topbar button, .upload h1, .drop-zone, .upload-card, .upload button').evaluateAll(nodes =>
          nodes.filter(node => {
            const rect = node.getBoundingClientRect()
            return rect.left < 0 || rect.right > innerWidth
          }).map(node => node.className || node.textContent))).toEqual([])
        if (width <= 390) {
          expect(await upload.locator('.drop-zone').evaluate(zone =>
            zone.querySelector('button')!.getBoundingClientRect().top >= zone.querySelector('.drop-copy')!.getBoundingClientRect().bottom)).toBe(true)
        }
      }
    }
    await next.click()
    await expect(page.locator('main.editor')).toBeVisible()
  })
}

for (const { width, height, touch } of [
  { width: 1440, height: 1000, touch: false },
  { width: 1280, height: 600, touch: false },
  { width: 390, height: 700, touch: true },
]) {
  test(`прокрутка шаблонов внутри формы нового проекта на ${width} × ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    await login(page)
    await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
    const form = page.getByRole('main', { name: 'Новый проект' })
    const heading = form.getByRole('heading', { name: 'Новый проект' })
    const name = form.getByLabel('Название проекта')
    const submit = form.getByRole('button', { name: 'Создать проект', exact: true })
    const grid = form.locator('.new-project-grid')
    const last = grid.locator('.template-card').last()
    await expect(heading).toBeInViewport({ ratio: 1 })
    await expect(name).toBeInViewport({ ratio: 1 })
    await expect(grid.locator('.template-card').first()).toBeInViewport()
    await expect(submit).toBeInViewport({ ratio: 1 })
    await expect(submit).toBeEnabled()
    await name.fill(`Серия ${width} × ${height}`)
    const fixedPositions = async () => Promise.all([heading, name, submit].map(element =>
      element.evaluate(node => node.getBoundingClientRect().top)))
    const before = await fixedPositions()
    const box = (await grid.boundingBox())!
    if (touch) {
      const session = await page.context().newCDPSession(page)
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      const x = box.x + box.width / 2
      const start = box.y + box.height * 0.88
      const distance = box.height * 0.76
      for (let swipe = 0; swipe < 18; swipe++) {
        await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: start }] })
        for (let step = 1; step <= 5; step++) {
          await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: start - distance * step / 5 }] })
        }
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        if (await grid.evaluate(node => node.scrollTop + node.clientHeight >= node.scrollHeight - 1)) break
      }
    } else {
      await grid.hover()
      await page.mouse.wheel(0, 10000)
    }
    await expect.poll(() => grid.evaluate(node => node.scrollHeight - node.clientHeight - node.scrollTop)).toBeLessThan(2)
    await expect(last).toBeInViewport({ ratio: 1 })
    expect(await fixedPositions()).toEqual(before)
    expect(await page.evaluate(() => [scrollY, document.documentElement.scrollWidth])).toEqual([0, width])
    await last.locator('.new-project-option').click({ force: true })
    await expect(last.getByRole('radio')).toBeDisabled()
    await expect(grid.getByRole('radio').first()).toBeChecked()
    await submit.click()
    await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
    await expect(page.getByText('Чистый фокус', { exact: true })).toBeVisible()
  })
}

test('клавиатура прокручивает сетку к выбранному шаблону и переводит фокус на создание', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await page.goto('/')
  await login(page)
  await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
  const form = page.getByRole('main', { name: 'Новый проект' })
  await form.getByLabel('Название проекта').fill('Серия с клавиатуры')
  const options = form.locator('input[type=radio]:enabled')
  await expect(options).toHaveCount(3)
  await page.keyboard.press('Tab')
  await expect(options.first()).toBeFocused()
  const total = await options.count()
  for (let index = 1; index < total; index++) await page.keyboard.press('ArrowRight')
  const last = form.locator('.template-card:not(.is-locked)').last()
  await expect(options.last()).toBeFocused()
  await expect(options.last()).toBeChecked()
  await expect(last).toBeInViewport({ ratio: 1 })
  await expect(last).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Tab')
  const submit = form.getByRole('button', { name: 'Создать проект' })
  await expect(submit).toBeFocused()
  await expect(submit).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => scrollY)).toBe(0)
})

test('10 проектов занимают два ряда и скрывают создание даже при поиске', async ({ page }) => {
  const projects = Array.from({ length: 10 }, (_, i): Card => ({
    projectId: randomUUID(), revision: 1, renderRevision: 1, updatedAt: new Date().toISOString(),
    projectName: `Проект ${i + 1}`, template: { id: 'frameless', version: 1 }, frameCount: 0,
    status: 'draft', thumbnailUrl: null, deletionPending: false,
  }))
  await page.route('**/api/v1/projects', route => route.fulfill({ json: { projects, atLimit: projects.length >= 10, nextCursor: null } }))
  await page.goto('/')
  await login(page, true)
  const cards = page.locator('article.cabinet-card')
  const create = page.getByRole('button', { name: 'Новый проект' })
  await expect(cards).toHaveCount(10)
  const templates = page.locator('footer').getByRole('link', { name: 'Шаблоны' })
  await expect(page.getByText(/Использовано 10 из 10 проектов/)).toBeVisible()
  await expect(page.getByText('10 проектов', { exact: true })).toHaveCount(0)
  await expect(page.getByText('Посмотреть тарифы')).toHaveCount(0)
  await expect(templates).toBeDisabled()
  await expect(templates).not.toHaveAttribute('href')
  await expect(create).toHaveCount(0)
  expect(await cards.evaluateAll(items => new Set(items.map(item => item.getBoundingClientRect().top)).size)).toBe(2)
  await page.getByRole('searchbox').fill('Проект 10')
  await expect(page.getByText('Найдено 1 проект', { exact: true })).toBeVisible()
  await expect(cards).toHaveCount(1)
  await expect(create).toHaveCount(0)
  projects.pop()
  await page.reload()
  await expect(cards).toHaveCount(9)
  await expect(templates).toHaveAttribute('href', '/templates')
  await expect(create).toBeVisible()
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
  await page.route(/\/api\/v1\/projects(?:\?|$)/, route => {
    if (route.request().method() !== 'GET') return route.continue()
    if (state === 'error') return route.fulfill({ status: 503, json: { code: 'ServiceUnavailable' } })
    const ordered = new URL(route.request().url()).searchParams.get('order') === 'asc' ? [...projects].reverse() : projects
    return route.fulfill({ json: { projects: state === 'empty' ? [] : ordered, nextCursor: null } })
  })
  await page.route('**/api/v1/demo-covers/*', route =>
    route.fulfill({ path: path.join(demo, fixture[Number(new URL(route.request().url()).pathname.split('/').pop())].cover!) }))
  await page.goto('/')
  await login(page, true)
  await expect(page.getByText('У вас пока нет проектов')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Новый проект' })).toBeEnabled()
  await screenshot(page, '08-projects-empty')
  state = 'error'
  await page.reload()
  await expect(page.getByText('Не удалось загрузить проекты')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Новый проект' })).toHaveCount(0)
  await screenshot(page, '08-projects-error')
  state = 'demo'
  await page.getByRole('button', { name: 'Повторить' }).click()
  const create = page.getByRole('button', { name: 'Новый проект', exact: true })
  const cards = page.locator('article.cabinet-card')
  const firstItem = page.locator('.cabinet-grid > :first-child')
  await expect(cards).toHaveCount(4)
  await expect(firstItem).toHaveAccessibleName('Новый проект')
  await expect(page.locator('.cabinet-search-count')).toHaveText('4 проекта')
  const search = page.getByRole('searchbox', { name: 'Поиск по проектам' })
  await search.fill('  пОЛк  ')
  await expect(cards.getByRole('heading')).toHaveText(['Полка', 'Полка — зимняя серия'])
  await expect(page.locator('.cabinet-search-count')).toHaveText('Найдено 2 проекта')
  await expect(firstItem).toHaveAccessibleName('Новый проект')
  const wide = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await search.fill('Полка — зимняя серия для декабря и января')
  await expect(page.getByRole('heading', { name: 'Проекты не найдены' })).toBeVisible()
  const clear = page.getByRole('button', { name: 'Очистить запрос', exact: true })
  await search.press('Tab')
  await expect(clear).toBeFocused()
  await expect(clear).toBeInViewport()
  await clear.press('Enter')
  await expect(search).toBeFocused()
  await expect(cards).toHaveCount(4)
  await search.fill('Фотоархив')
  await page.getByRole('button', { name: 'Очистить поиск', exact: true }).click()
  await expect(search).toHaveValue('')
  await page.setViewportSize(wide)
  await page.getByRole('button', { name: /сначала новые/ }).click()
  await expect(cards.first().getByRole('heading')).toHaveText(projects[3].projectName)
  await expect(firstItem).toHaveAccessibleName('Новый проект')
  await create.locator('.cabinet-create-label').click()
  await page.getByRole('button', { name: 'Мои проекты', exact: true }).click()
  await expect(create).toBeFocused()
  await expect(cards.first().getByRole('heading')).toHaveText(projects[3].projectName)
  await page.getByRole('button', { name: /сначала старые/ }).click()
  await expect(cards.first().getByRole('heading')).toHaveText(projects[0].projectName)
  await expect(page.locator('.cabinet-thumb.has-cover > img')).toHaveCount(3)
  await page.locator('.cabinet-thumb.has-cover > img').evaluateAll(images =>
    Promise.all(images.map(image => (image as HTMLImageElement).decode())))
  const boxes = await Promise.all((await cards.all()).map(card => card.boundingBox()))
  const cover = await cards.first().locator('.cabinet-thumb > img').boundingBox()
  const createBox = (await create.boundingBox())!
  expect(createBox.x).toBeCloseTo(64, 0)
  expect(createBox.width).toBeCloseTo(boxes[0]!.width, 1)
  expect(createBox.height).toBeCloseTo(boxes[0]!.height)
  expect(boxes[0]!.y).toBeCloseTo(380, -1)
  expect(boxes[1]!.x - boxes[0]!.x - boxes[0]!.width).toBeCloseTo(18)
  expect(new Set(boxes.filter(box => box!.y === createBox.y).map(box => box!.height)).size).toBe(1)
  expect(await page.locator('.cabinet-grid').evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length)).toBe(5)
  expect(boxes[0]!.height).toBeLessThan(360)
  expect(cover!.width).toBeCloseTo(99, 0)
  expect(cover!.height).toBe(176)
  await screenshot(page, '27-projects-create-card')
  await create.hover()
  await expect(create.locator('.cabinet-thumb')).toHaveCSS('background-color', 'rgb(232, 242, 223)')
  await screenshot(page, '27-create-project-card-hover')
  await page.getByRole('button', { name: /По дате изменения/ }).focus()
  await page.keyboard.press('Tab')
  await expect(create).toBeFocused()
  await expect(create).toHaveCSS('outline-color', 'rgb(82, 110, 42)')
  await screenshot(page, '27-create-project-card-focus')
  await expect(cards.last().locator('.cabinet-thumb')).toHaveCSS('background-color', 'rgb(237, 241, 233)')
  const first = cards.first().locator('summary')
  await first.click()
  await screenshot(page, '08-projects')
  await cards.first().getByRole('button', { name: 'Дублировать' }).click()
  await screenshot(page, '09-project-duplicate')
  await page.getByRole('button', { name: 'Отмена' }).click()
  await first.click()
  await cards.first().getByRole('button', { name: 'Удалить' }).click()
  const preview = page.locator('.delete-preview')
  await expect(preview.locator('strong')).toHaveText(projects[0].projectName)
  await expect(preview.locator('.has-cover img')).toBeVisible()
  await screenshot(page, '10-project-delete')
  await page.keyboard.press('Escape')

  await page.setViewportSize({ width: 1280, height: 1000 })
  projects[3].projectName = 'Полка — зимняя серия с длинным названием для следующего релиза'
  await page.reload()
  const last = cards.last().locator('summary')
  await expect(cards.last().getByRole('heading')).toHaveText(projects[3].projectName)
  await cards.last().locator('h2 button').focus()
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
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(preview.locator('strong')).toHaveText(projects[3].projectName)
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await screenshot(page, '10-project-delete-mobile')
})

test('перенос, загрузка и три состояния сохранения на реальном кабинете', async ({ page }) => {
  await page.goto('/')
  await startGuestSeries(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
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
  await page.getByRole('button', { name: 'СкринПак, главная' }).click()
  await login(page, true)
  const transfer = page.getByRole('dialog', { name: 'Найден локальный черновик' })
  await expectRendered(transfer.locator('.import-summary canvas'), 1)
  await expect(page.locator('.cabinet-list .lede')).toContainText('У вас пока нет проектов')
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
  const editorViewport = page.viewportSize()!
  await page.setViewportSize({ width: 1920, height: 940 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0)
  await expect(page.locator('.stage-footer')).toBeInViewport({ ratio: 1 })
  await page.setViewportSize(editorViewport)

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
  await page.getByRole('button', { name: 'Полка — зимняя серия', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Продолжить', exact: true })).toBeDisabled()
  await screenshot(page, '13-upload-from-projects')
})
