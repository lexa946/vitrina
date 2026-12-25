import { provisionPro } from './pro-account'
import { startGuestSeries } from '../guest-series'
import { setSeriesCount } from '../series-count'
import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'
import { delayImport } from '../delayed-import'

const fixtures = ['01-today', '02-calendar', '03-projects'].map(name =>
  path.resolve(`assets/punkt-screens/${name}.png`))
async function evidence(page: Page, name: string) {
  const folder = process.env.SKRINPAK_CABINET_EVIDENCE
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: path.join(folder, name + '.png') })
}
const signIn = async (page: Page, pro = false) => {
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const form = page.getByRole('dialog', { name: /^(Введите email|Введите код из письма)$/ })
  const email = `qa-${randomUUID()}@skrinpak.test`
  if (pro) await provisionPro(email)
  await form.getByLabel('Email').fill(email)
  await form.getByRole('button', { name: 'Получить код' }).click()
  const shown = form.getByLabel('ТЕСТОВЫЙ код')
  await expect(shown).toHaveText(/^\d{6}$/)
  await expect(form.getByRole('button', { name: /Новый код через/ })).toBeDisabled()
  await evidence(page, 'test-code')
  await form.getByLabel('Одноразовый код').fill((await shown.textContent())!)
  await expect(page.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
  return email
}

async function createProject(page: Page, name = 'Проект без названия') {
  await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
  const form = page.getByRole('main', { name: 'Новый проект' })
  await form.getByLabel('Название проекта').fill(name)
  await form.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.locator('main.upload').or(form.getByRole('alert'))).toBeVisible()
}

test('Повторное создание проекта с тем же названием запрещено', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  await createProject(page, 'Весна')
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByRole('button', { name: 'Мои проекты', exact: true }).click()
  const response = page.waitForResponse(r => r.url().endsWith('/api/v1/projects') && r.request().method() === 'POST')
  await createProject(page, 'Весна')
  expect((await response).status()).toBe(409)
  await expect(page.getByText('Проект с таким названием уже есть. Выберите другое название.')).toBeVisible()
  await page.getByLabel('Название проекта').fill('Лето')
  await page.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
})

test('Занятое название при переименовании и дублировании можно исправить', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  for (const name of ['Весна', 'Лето']) {
    await createProject(page, name)
    await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
    await page.getByRole('button', { name: 'Мои проекты', exact: true }).click()
  }

  async function checkDialog(action: string, freeName: string) {
    const dialog = page.getByRole('dialog')
    const input = dialog.getByLabel('Название проекта')
    const submit = dialog.getByRole('button', { name: action, exact: true })
    await input.fill('  ВЕСНА  ')
    await submit.click()
    await expect(dialog.getByRole('alert')).toContainText('Проект с таким названием уже есть')
    await expect(input).toBeEditable()
    await input.fill(freeName)
    await submit.click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('heading', { name: freeName, exact: true })).toBeVisible()
  }

  await page.getByLabel('Действия проекта Лето').click()
  await page.getByRole('button', { name: 'Переименовать', exact: true }).click()
  await checkDialog('Сохранить', 'Осень')
  await page.getByLabel('Действия проекта Осень').click()
  await page.getByRole('button', { name: 'Дублировать', exact: true }).click()
  await checkDialog('Создать копию', 'Зима')
  await page.getByRole('button', { name: 'Осень', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  await page.getByRole('button', { name: 'Переименовать проект' }).click()
  await checkDialog('Сохранить', 'Сентябрь')
  await page.locator('.cabinet-back').click()
  await page.reload()
  await expect(page.locator('.cabinet-card h2 button')).toHaveCount(3)
  for (const name of ['Весна', 'Зима', 'Сентябрь']) {
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
  }
})

test('Загрузка скриншотов помещается на Full HD без прокрутки', async ({ page }) => {
  await page.goto('/')
  await signIn(page)
  await createProject(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  for (const count of [0, 5, 10]) {
    if (count) {
      await page.getByLabel('Исходные скриншоты').setInputFiles(Array.from({ length: 5 }, (_, i) => fixtures[i % 3]))
      await expect(page.locator('.upload-card')).toHaveCount(count)
    }
    await page.setViewportSize({ width: 2560, height: 1440 })
    await expect(page.locator('.drop-zone')).toHaveCSS('min-height', count ? '0px' : '384px')
    for (const [width, height] of [[1920, 1080], [1920, 930], [1536, 740], [1536, 720]]) {
      await page.setViewportSize({ width, height })
      const size = await page.evaluate(() => {
        const root = document.documentElement
        return [root.scrollWidth, root.scrollHeight]
      })
      expect(size, `${count} файлов при ${width} × ${height}`).toEqual([width, height])
      await expect(page.getByRole('button', { name: 'Продолжить', exact: true })).toBeInViewport({ ratio: 1 })
    }
  }
})

async function zip(page: Page) {
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  const data = unzipSync(await readFile((await (await pending).path())!))
  expect(Object.keys(data)).toEqual(['01.png', '02.png', '03.png'])
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
  return data
}

test('Конструктор требует третий исходник и отмечает скачанную серию экспортированной', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
  const form = page.getByRole('main', { name: 'Новый проект' })
  await form.getByLabel('Название проекта').fill('Короткая Геометрия')
  await form.locator('.new-project-option').filter({ hasText: 'Конструктор' }).click()
  await expect(form.getByRole('radio', { name: 'Конструктор', exact: true })).toBeChecked()
  await form.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures.slice(0, 2))
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await setSeriesCount(page, 3)
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Экспорт', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Назначить исходник для 03' }).click()
  await page.getByRole('tab', { name: 'Исходники' }).click()
  const picker = page.waitForEvent('filechooser')
  await page.locator('.add-source').click()
  await (await picker).setFiles(fixtures[2])
  await expect(page.locator('.source-row')).toHaveCount(3)
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  await zip(page)
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByRole('article').filter({ hasText: 'Короткая Геометрия' }).getByText('Экспортирован', { exact: true })).toBeVisible()
})

test('кабинет повторяет загрузку в то же пустое назначение общего телефона', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
  const form = page.getByRole('main', { name: 'Новый проект' })
  await form.getByLabel('Название проекта').fill('Повтор назначения Панорамы')
  await form.locator('.new-project-option').filter({ hasText: 'Амфитеатр' }).click()
  await form.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures[0])
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  const shared = page.getByRole('combobox', { name: 'Кадры 02–03', exact: true })
  const last = page.getByRole('combobox', { name: 'Кадр 04', exact: true })
  const badPicker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Добавить файл' }).click()
  await (await badPicker).setFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('broken') })
  const retryPicker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Заменить broken.png', exact: true }).click()
  await (await retryPicker).setFiles(fixtures[2])
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(3).click()
  await last.selectOption({ label: '03-projects.png' })
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await shared.selectOption({ label: '03-projects.png' })
  await expect(shared.locator('option:checked')).toHaveText('03-projects.png')
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(3).click()
  await expect(last).toHaveValue('')
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(shared).toHaveValue('')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(shared.locator('option:checked')).toHaveText('03-projects.png')
})

test('тексты серии в кабинете используют общую историю и восстанавливаются после перезагрузки', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  await createProject(page, 'Тексты серии — тест сохранения')
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByRole('button', { name: 'Тексты серии', exact: true }).click()
  const second = page.getByRole('article', { name: 'Кадр 02', exact: true })
  const title = second.getByRole('textbox', { name: 'Заголовок кадра', exact: true })
  await title.fill('Пункт\nна каждый день')
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(title).toHaveValue('')
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await expect(title).toHaveValue('Пункт\nна каждый день')
  await expect(page.getByRole('status').filter({ hasText: 'Все изменения сохранены' })).toBeVisible({ timeout: 20_000 })
  await page.reload()
  await expect(page).toHaveURL('/editor/texts')
  await expect(title).toHaveValue('Пункт\nна каждый день')
  await title.focus()
  await page.getByRole('button', { name: 'К редактированию кадра 02' }).click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Пункт\nна каждый день')
})

test('выход из облачного проекта отбрасывает запоздавший импорт', async ({ page }) => {
  const delayed = await delayImport(page)
  await page.goto('/')
  await signIn(page, true)
  await createProject(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await delayed.hold()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures[0])
  await delayed.waiting()
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByText('Нет кадров')).toBeVisible()
  await expect(page.locator('.cabinet-grid').locator(':scope > *').first()).toHaveRole('button')
  await expect(page.locator('.cabinet-search-count')).toHaveText('1 проект')
  await delayed.release()
  await page.reload()
  await expect(page.getByText('Нет кадров')).toBeVisible()
})

test('тестовый вход подсказывает адрес localhost при открытии с 127.0.0.1', async ({ page, baseURL }) => {
  test.skip(!process.env.SKRINPAK_CABINET_BASE_URL || !baseURL || new URL(baseURL).hostname !== 'localhost',
    'Для обоих адресов нужен запущенный Docker Compose.')
  const origin = new URL(baseURL!)
  const alias = new URL(origin)
  alias.hostname = '127.0.0.1'
  await page.goto(alias.href)
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'Вход', exact: true })
  await expect(modal.getByRole('alert')).toHaveText(`Вход доступен по адресу ${origin.origin}.`)
  await modal.getByRole('button', { name: 'Открыть кабинет' }).click()
  await page.waitForURL(origin.href)
  await signIn(page)
})

test('тестовый вход, нулевая серия, ZIP, второе устройство, копия и удаление', async ({ browser, page, baseURL }) => {
  await page.goto('/')
  await signIn(page, true)
  await createProject(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByText('Нет кадров')).toBeVisible()
  await page.getByRole('heading', { name: 'Проект без названия' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures.slice(0, 2))
  await expect(page.getByText('Принято 2 из 10')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Продолжить', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByText('Чистый фокус · 2 кадра')).toBeVisible()
  await page.locator('.cabinet-card h2 button').click()
  await expect(page.getByText('Принято 2 из 10')).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures[2])
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByLabel('Заголовок кадра').fill('Версия для кабинета')
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.sources-panel').getByLabel('Профиль')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'К загрузке' })).toHaveCount(0)
  let exportKey = ''
  await page.route('**/api/v1/projects/*/exports', route => {
    exportKey = route.request().headers()['idempotency-key']
    return route.abort('failed')
  })
  await zip(page)
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByText('Черновик', { exact: true })).toBeVisible()
  await page.unroute('**/api/v1/projects/*/exports')
  const retry = page.waitForRequest(request => request.url().endsWith('/exports'))
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  expect((await retry).headers()['idempotency-key']).toBe(exportKey)
  await expect(page.getByText('Экспортирован', { exact: true })).toBeVisible()
  await expect(page.locator('.cabinet-thumb img')).toBeVisible()
  await evidence(page, 'projects')
  await page.locator('.cabinet-thumb img').click()
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Версия для кабинета')
  await page.getByRole('button', { name: 'Мои проекты' }).click()

  const device = await browser.newContext({ storageState: await page.context().storageState(), baseURL })
  try {
    const remote = await device.newPage()
    await remote.goto('/')
    await expect(remote.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
    await remote.getByLabel('Действия проекта Проект без названия').click()
    await expect(remote.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
    await remote.getByRole('button', { name: 'Дублировать' }).click()
    await remote.getByLabel('Название проекта').fill('Следующий релиз')
    await remote.getByRole('button', { name: 'Создать копию' }).click()
    const copy = remote.getByRole('article').filter({ hasText: 'Следующий релиз' })
    await expect(copy.getByText('Черновик', { exact: true })).toBeVisible()
    const original = remote.getByRole('article').filter({ hasText: 'Проект без названия' })
    await original.locator('summary').click()
    await original.getByRole('button', { name: 'Удалить' }).click()
    await remote.getByRole('dialog', { name: 'Удалить «Проект без названия»?' }).getByRole('button', { name: 'Удалить' }).click()
    await expect(original).toHaveCount(0, { timeout: 10_000 })
    await copy.locator('h2 button').click()
    await expect(remote.getByLabel('Заголовок кадра')).toHaveValue('Версия для кабинета')
    await zip(remote)
  } finally { await device.close() }
})

test('перенос при лимите не начинает загрузку и оставляет черновик', async ({page}) => {
  await page.goto('/')
  await startGuestSeries(page)
  await page.locator('input[type=file]').setInputFiles(fixtures[0])
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.getByRole('button', {name:'СкринПак, главная'}).click()
  await page.route('**/api/v1/projects', route => route.fulfill({json:{
    atLimit:true, projects:[{projectId:randomUUID(), projectName:'Релиз', updatedAt:new Date().toISOString(),
      status:'draft', template:{id:'clean',version:1}, frameCount:0}], nextCursor:null,
  }}))
  await signIn(page)
  const modal = page.getByRole('dialog',{name:'Найден локальный черновик'})
  await expect(modal.getByText(/Лимит облачных проектов исчерпан/)).toBeVisible()
  await expect(modal.getByRole('button',{name:'Сохранить в кабинете'})).toBeDisabled()
  await modal.getByRole('button',{name:'Не сейчас'}).click()
  await page.locator('.account-menu summary').click()
  await expect(page.getByRole('button',{name:'Перенести локальный черновик'})).toBeVisible()
})

test('явный перенос гостевого черновика возобновляется после сбоя и перезагрузки', async ({ page }) => {
  await page.goto('/')
  await startGuestSeries(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures[0])
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.getByRole('button', { name: 'СкринПак, главная' }).click()
  await signIn(page)
  let modal = page.getByRole('dialog', { name: 'Найден локальный черновик' })
  await modal.getByRole('button', { name: 'Не сейчас' }).click()
  await page.locator('.account-menu summary').click()
  await page.getByRole('button', { name: 'Перенести локальный черновик' }).click()
  let uploads = 0
  await page.route('**/api/v1/uploads/*/content', route => ++uploads >= 2 ? route.abort('failed') : route.continue())
  await modal.getByRole('button', { name: 'Сохранить в кабинете' }).click()
  await expect(modal.getByText(/Черновик доступен в этом браузере/)).toBeVisible({ timeout: 20_000 })
  await expect(modal.locator('.import-summary canvas')).toBeVisible()
  await page.unroute('**/api/v1/uploads/*/content')
  await page.reload()
  modal = page.getByRole('dialog', { name: 'Найден локальный черновик' })
  await modal.getByRole('button', { name: 'Продолжить перенос' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Принято 1 из 10')).toBeVisible()
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.locator('.account-menu summary').click()
  await page.getByRole('button', { name: 'Выйти', exact: true }).click()
  await page.getByRole('dialog', { name: 'Выйти из аккаунта?' }).getByRole('button', { name: 'Выйти', exact: true }).click()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(page.getByText('Принято 1 из 10')).toBeVisible()
})

test('логотип, название проекта, шаблон и палитры серии сохраняются', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  const profile = page.locator('.account-menu')
  await profile.locator('summary').click()
  await expect(profile.getByRole('button', { name: 'Выйти' })).toBeVisible()
  await expect(profile.getByRole('button', { name: 'Шаблоны', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Новый проект' }).click()
  await expect(page.getByRole('heading', { name: 'Новый проект' })).toBeVisible()
  await page.locator('.cabinet-back').click()
  const tab = page.locator('.nav').getByRole('button', { name: 'Мои проекты' })
  await expect(tab).toHaveAttribute('aria-current', 'page')
  expect(await tab.evaluate(element => getComputedStyle(element, '::after').width))
    .toBe(await tab.evaluate(element => getComputedStyle(element).width))
  await page.getByRole('button', { name: 'Новый проект' }).click()
  const setup = page.getByRole('main', { name: 'Новый проект' })
  const createButton = setup.getByRole('button', { name: 'Создать проект' })
  const projectName = setup.getByLabel('Название проекта')
  await expect(createButton).toBeEnabled()
  for (const value of ['', '   ']) {
    await projectName.fill(value)
    await createButton.click()
    await expect(projectName).toBeFocused()
    await expect(projectName).toHaveAttribute('aria-invalid', 'true')
    await expect(setup.getByText('Введите название проекта.')).toBeVisible()
  }
  await expect(setup.getByRole('radio', { name: 'Чистый фокус' })).toBeChecked()
  await expect(setup.getByRole('radio')).toHaveCount(12)
  await projectName.fill('Первый релиз')
  await expect(projectName).toHaveAttribute('aria-invalid', 'false')
  await setup.getByRole('radio', { name: 'Чистый фокус' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(setup.getByRole('radio', { name: 'Сдвиг' })).toBeChecked()
  await setup.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.locator('main.upload').getByText('Сдвиг', { exact: true })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByLabel('Заголовок кадра').fill('Новый релиз')
  await page.getByLabel('Начало фона', { exact: true }).fill('#050505')
  await page.getByLabel('Цвет текста', { exact: true }).fill('#ff00ff')
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  const images = await zip(page)
  const hasTextColor = await page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const pixels = ctx.getImageData(80, 252, 950, 200).data
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 255 && pixels[i + 1] === 0 && pixels[i + 2] === 255) return true
    }
    return false
  }, [...images['01.png']])
  expect(hasTextColor).toBe(true)
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  await page.getByRole('button', { name: 'Переименовать проект' }).click()
  const rename = page.getByRole('dialog', { name: 'Переименовать проект' })
  await rename.getByLabel('Название проекта').fill('Второй релиз')
  await rename.getByRole('button', { name: 'Сохранить', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Второй релиз' })).toBeVisible()
  await page.locator('.cabinet-back').click()
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Второй релиз' })).toBeVisible()
  await expect(page.getByText('Экспортирован', { exact: true })).toBeVisible()
  await page.locator('.cabinet-card h2 button').click()
  await expect(page.getByLabel('Начало фона', { exact: true })).toHaveValue('#050505')
  await expect(page.getByLabel('Цвет текста', { exact: true })).toHaveValue('#ff00ff')
})

test('подгонка на втором устройстве и защита схемы', async ({ browser, page, baseURL }) => {
  await page.goto('/')
  await signIn(page, true)
  await page.getByRole('button', { name: 'Новый проект', exact: true }).click()
  await page.locator('.new-project-option').filter({ hasText: 'Заголовок снизу' }).click()
  const identity = await (await page.request.get('/api/v1/session')).json()
  const headers = { 'X-Skrinpak-Account': identity.account.id, 'X-CSRF-Token': identity.csrf,
    Origin: new URL(baseURL!).origin, 'X-Skrinpak-Snapshot-Schema': '2' }
  await page.getByLabel('Название проекта').fill('Подгонка')
  await page.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.locator('main.upload')).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Подгонка' })).toBeVisible({ timeout: 30_000 })
  await page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByLabel('Масштаб', { exact: true }).press('End')
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  const listing = await (await page.request.get('/api/v1/projects', { headers })).json()
  expect(listing.projects).toHaveLength(1)
  const id = listing.projects[0].projectId
  const route = `/api/v1/projects/${id}`
  const legacyRead = await page.request.get(route, { headers: { 'X-Skrinpak-Account': headers['X-Skrinpak-Account'] } })
  expect(legacyRead.status()).toBe(409)
  expect((await legacyRead.json()).code).toBe('ClientUpgradeRequired')
  const current = await (await page.request.get(route, { headers })).json()
  expect(current.snapshot.frames[0].fit.placements['title-bottom@1'].zoom).toBe(3)

  const remote = await browser.newContext({ baseURL, storageState: await page.context().storageState() })
  try {
    const other = await remote.newPage()
    await other.goto('/')
    await other.locator('.cabinet-card h2 button').click()
    await other.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
    const dialog = other.getByRole('dialog', { name: 'Редактировать скриншот' })
    await expect(dialog.getByLabel('Масштаб', { exact: true })).toHaveValue('3')
    await dialog.getByRole('button', { name: 'Закрыть' }).click()
    await other.getByRole('button', { name: 'Сменить шаблон' }).click()
    await other.getByTestId('switch-clean').click()
    await other.getByRole('button', { name: 'Применить шаблон' }).click()
    await expect(other.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
    const clean = await (await page.request.get(route, { headers })).json()
    const v1 = { ...clean.snapshot, schemaVersion: 1,
      frames: clean.snapshot.frames.map(({ fit, ...frame }: Record<string, unknown>) => frame) }
    const oldWrite = await page.request.put(route + '/head', { data: v1,
      headers: { ...headers, 'If-Match': `"${clean.revision}"`, 'Idempotency-Key': randomUUID() } })
    expect(oldWrite.status()).toBe(409)
    expect((await oldWrite.json()).code).toBe('ClientUpgradeRequired')
    await zip(other)
  } finally { await remote.close() }
})

test('конфликт двух открытых редакторов, правки проигравшего сохраняются копией', async ({ browser, page, baseURL }) => {
  await page.goto('/')
  await signIn(page, true)
  await createProject(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  const device = await browser.newContext({ storageState: await page.context().storageState(), baseURL })
  try {
    const remote = await device.newPage()
    await remote.goto('/')
    await remote.locator('.cabinet-card h2 button').click()
    await expect(remote.getByText('Все изменения сохранены')).toBeVisible()
    await page.getByLabel('Заголовок кадра').fill('Версия первого устройства')
    await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
    await remote.getByLabel('Заголовок кадра').fill('Версия второго устройства')
    await expect(remote.getByText(/Проект изменился на другом устройстве/)).toBeVisible({ timeout: 20_000 })
    await evidence(remote, 'conflict')
    remote.once('dialog', dialog => dialog.accept('Серия со второго устройства'))
    await remote.getByRole('button', { name: 'Сохранить мои правки как новый проект' }).click()
    await expect(remote.getByRole('heading', { name: 'Серия со второго устройства' })).toBeVisible({ timeout: 20_000 })
    await expect(remote.getByLabel('Заголовок кадра')).toHaveValue('Версия второго устройства')
    await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Версия первого устройства')
    await remote.getByRole('button', { name: 'Мои проекты' }).click()
    await expect(remote.getByRole('article')).toHaveCount(2)
  } finally { await device.close() }
})

test('редактор скрывается при отзыве сессии и повторяет подтверждённую запись после входа', async ({ page }) => {
  test.skip(Boolean(process.env.SKRINPAK_CABINET_BASE_URL), 'Управление временем кода требует отдельного тестового PostgreSQL.')
  await page.goto('/')
  const email = await signIn(page)
  await createProject(page)
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  const identity = await (await page.request.get('/api/v1/session')).json()
  const seen: string[] = []
  await page.route('**/api/v1/projects/*/head', async route => {
    seen.push(route.request().headers()['idempotency-key'])
    if (seen.length !== 1) return route.continue()
    const saved = await route.fetch()
    expect(saved.status()).toBe(200)
    const logout = await page.request.post('/api/v1/auth/logout', { headers: {
      Origin: 'http://localhost:5180', 'X-CSRF-Token': identity.csrf, 'X-Skrinpak-Account': identity.account.id,
    } })
    expect(logout.status()).toBe(204)
    await route.fulfill({ status: 401, json: { code: 'SignInRequired' } })
  })
  await page.getByLabel('Заголовок кадра').fill('Снимок после повторного входа')
  const login = page.getByRole('dialog', { name: 'Войдите снова' })
  await expect(login).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.editor')).toHaveCount(0)
  await evidence(page, 'relogin')
  const require = createRequire(new URL('../../server/package.json', import.meta.url))
  const { Pool } = require('pg')
  const pool = new Pool({ connectionString: `postgresql://skrinpak_probe:local-skrinpak-probe-db@127.0.0.1:${Number(process.env.PROBE_DB_PORT ?? 55443)}/skrinpak_probe` })
  try {
    await pool.query("UPDATE cabinet_login_challenges SET created_at=now()-interval '61 seconds' WHERE email=$1", [email])
  } finally { await pool.end() }
  await expect(login.getByLabel('Email')).toHaveValue(email)
  await login.getByRole('button', { name: 'Получить код' }).click()
  const codeDialog = page.getByRole('dialog', { name: 'Введите код из письма' })
  const code = codeDialog.getByLabel('ТЕСТОВЫЙ код')
  await expect(code).toHaveText(/^\d{6}$/)
  await codeDialog.getByLabel('Одноразовый код').fill((await code.textContent())!)
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Снимок после повторного входа')
  expect(new Set(seen).size).toBe(1)
  expect(seen).toHaveLength(2)
})

test('кабинет восстанавливает раскладку V3, лишние исходники и подгонку общего телефона', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  await createProject(page, 'Серия V3')
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles([...fixtures, path.resolve('assets/punkt-screens/04-focus.png')])
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  const comparison = page.getByRole('dialog', { name: 'Сменить шаблон' })
  await comparison.getByTestId('switch-panorama').click()
  await expect(comparison.getByText('Доступны вне серии', { exact: true })).toHaveCount(0)
  await comparison.getByRole('button', { name: 'Применить шаблон' }).click()
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(page.getByLabel('Кадров в серии')).toHaveText(String(fixtures.length + 1))
  await page.getByRole('button', { name: 'Повторить действие' }).click()
  await setSeriesCount(page, 5)
  const slot = page.getByRole('combobox', { name: 'Кадры 02–03', exact: true })
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await slot.selectOption({ index: 4 })
  const assigned = await slot.inputValue()
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(3).click()
  await page.getByRole('tab', { name: 'Исходники' }).click()
  await page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
  await fit.getByRole('slider', { name: 'Масштаб' }).press('End')
  await fit.getByRole('button', { name: 'Применить', exact: true }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  await comparison.getByTestId('switch-geometry').click()
  await comparison.getByRole('button', { name: 'Применить шаблон' }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 30_000 })
  await page.reload()
  await expect(page).toHaveURL('/editor')
  await expect(page.locator('.source-row')).toHaveCount(4)
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  await comparison.getByTestId('switch-panorama').click()
  await comparison.getByRole('button', { name: 'Применить шаблон' }).click()
  await expect(page.getByLabel('Кадров в серии')).toHaveText('5')
  await page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option').nth(2).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(slot).toHaveValue(assigned)
  await page.getByRole('tab', { name: 'Исходники' }).click()
  await page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
  await expect(fit.getByRole('slider', { name: 'Масштаб' })).toHaveValue('3')
  await fit.getByRole('button', { name: 'Закрыть' }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  await page.getByRole('button', { name: 'Кадры', exact: true }).click()
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(slot).toHaveValue(assigned)
  await page.getByRole('tab', { name: 'Исходники' }).click()
  await expect(page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ })).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('UI-аудит: кабинет сохраняет Мою палитру отдельно от пресетов', async ({ page }) => {
  await page.goto('/')
  await signIn(page, true)
  await createProject(page, 'Цвета красной ленты')
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByRole('button', { name: 'Сменить шаблон' }).click()
  const comparison = page.getByRole('dialog', { name: 'Сменить шаблон' })
  await comparison.getByTestId('switch-red-ribbon').click()
  await comparison.getByRole('button', { name: 'Применить шаблон' }).click()
  const palette = page.getByLabel('Цветовая палитра')
  const color = page.getByLabel('Начало фона', { exact: true })
  await palette.getByRole('button', { name: 'Альтернативная' }).click()
  await color.fill('#17d43b')
  await palette.getByRole('button', { name: 'Основная' }).click()
  await expect(color).not.toHaveValue('#17d43b')
  await color.fill('#6842a7')
  await color.blur()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  await page.reload()
  await expect(page).toHaveURL('/editor')
  await expect(color).toHaveValue('#6842a7')
  await palette.getByRole('button', { name: 'Альтернативная' }).click()
  await expect(color).toHaveValue('#b93457')
  await palette.getByRole('button', { name: 'Моя палитра' }).click()
  await expect(color).toHaveValue('#6842a7')
  await page.getByRole('button', { name: 'Отменить действие' }).click()
  await expect(color).toHaveValue('#b93457')
})

const profileRuns = Number(process.env.SKRINPAK_CABINET_MEASURE ?? 0)
if (profileRuns > 0) {
  for (const profile of [
    { name: 'Основной', down: 50, up: 20, rtt: 50 },
    { name: 'Ограниченный', down: 20, up: 5, rtt: 100 },
  ]) {
    test(`Замеры сохранения · ${profile.name}`, async ({ page, context }, info) => {
      test.setTimeout(profileRuns * 240_000)
      const base = await readFile(fixtures[0])
      const fixture = (name: string) => {
        const chunk = Buffer.alloc(2 * 1024 ** 2 - base.length, 'a')
        chunk.writeUInt32BE(chunk.length - 12, 0)
        chunk.write('tEXtCabinet probe\0' + randomUUID(), 4)
        chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
        return { name, mimeType: 'image/png', buffer: Buffer.concat([base.subarray(0, -12), chunk, base.subarray(-12)]) }
      }
      await page.goto('/')
      await signIn(page, true)
      const cdp = await context.newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: profile.rtt, downloadThroughput: profile.down * 125_000,
        uploadThroughput: profile.up * 125_000,
      })
      const samples = { firstTen: [] as number[], text: [] as number[], replacement: [] as number[] }
      const saved = () => expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 125_000 })
      for (let iteration = 0; iteration < profileRuns; iteration++) {
        const newFiles = Array.from({ length: 10 }, (_, i) => fixture(`измерение-${i + 1}.png`))
        await createProject(page)
        await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
        let start = performance.now()
        await page.locator('input[type=file]').setInputFiles(newFiles)
        await page.getByRole('button', { name: 'Продолжить', exact: true }).click({ timeout: 125_000 })
        await saved()
        samples.firstTen.push(Math.round(performance.now() - start))
        start = performance.now()
        await page.getByLabel('Заголовок кадра').fill('Измерение правки текста')
        await saved()
        samples.text.push(Math.round(performance.now() - start))
        const next = fixture('измерение-замена.png')
        await page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }).click()
        const fit = page.getByRole('dialog', { name: 'Редактировать скриншот' })
        start = performance.now()
        await fit.getByLabel('Заменить файл').setInputFiles(next)
        await fit.getByRole('button', { name: 'Применить', exact: true }).click()
        await expect(page.locator('.source-row').first().getByRole('button', { name: /Редактировать скриншот/ }))
          .toHaveAttribute('aria-label', `Редактировать скриншот ${next.name}`)
        await saved()
        samples.replacement.push(Math.round(performance.now() - start))
        await page.getByRole('button', { name: 'Мои проекты' }).click()
        await page.getByLabel('Действия проекта Проект без названия').click()
        await page.getByRole('button', { name: 'Удалить' }).click()
        await page.getByRole('dialog', { name: /Удалить «/ }).getByRole('button', { name: 'Удалить' }).click()
        await expect(page.getByText('У вас пока нет проектов')).toBeVisible()
      }
      const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1]
      const result = JSON.stringify({ profile, runs: profileRuns, bytesPerSource: 2 * 1024 ** 2, samples,
        ...(profileRuns > 1 ? { p95: Object.fromEntries(Object.entries(samples).map(([name, values]) => [name, p95(values)])) } : {}) })
      await info.attach('cabinet-save-measurements', { body: result, contentType: 'application/json' })
      console.log(result)
    })
  }
}

test('кабинет сохраняет кадр без исходника и восстанавливает его текст', async ({ page }) => {
  await page.goto('/')
  await signIn(page)
  await createProject(page, 'Серия с пустым кадром')
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  const saved = page.getByText('Все изменения сохранены')
  await expect(saved).toBeVisible({ timeout: 20_000 })
  const cards = page.getByRole('listbox', { name: 'Кадры серии' }).getByRole('option')
  const title = page.getByLabel('Заголовок кадра')
  const response = page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/head'))
  await setSeriesCount(page, 4)
  await cards.last().click()
  await title.fill('Пустой экран')
  await title.blur()
  expect((await response).status()).toBe(200)
  await expect(saved).toBeVisible({ timeout: 20_000 })
  await page.reload()
  await expect(page).toHaveURL('/editor')
  await expect(cards).toHaveCount(4)
  await cards.last().click()
  await expect(title).toHaveValue('Пустой экран')
  await page.getByRole('tab', { name: 'Назначения' }).click()
  const slots = page.locator('.source-assignments select')
  await expect(slots.last()).toHaveValue('')
  const firstFrame = await slots.first().inputValue()
  await slots.last().selectOption(firstFrame)
  await expect(slots.first()).toHaveValue('')
  await expect(saved).toBeVisible({ timeout: 20_000 })
  await page.reload()
  await expect(page).toHaveURL('/editor')
  await page.getByRole('tab', { name: 'Назначения' }).click()
  await expect(slots.first()).toHaveValue('')
  await expect(slots.last()).toHaveValue(firstFrame)
})

test('возврат после оплаты обновляет историю и завершает опрос', async ({ page }) => {
  await page.goto('/')
  await signIn(page)
  let checks = 0
  await page.route('**/api/v1/billing', route => route.fulfill({ json: {
    enabled: true, rows: [{
      id: 'order', status: ++checks === 1 ? 'pending' : 'succeeded',
      created_at: '2026-01-01T00:00:00Z', refunded: '0.00'
    }]
  } }))
  await page.goto('/account?payment=return')
  await expect(page.getByText(/Ждём подтверждения/)).toBeVisible()
  await expect(page).toHaveURL(/\/account$/, { timeout: 12000 })
  await expect(page.locator('.billing-state.succeeded')).toHaveText('Оплачен')
  await expect(page.getByRole('button', { name: /Отметить тестовый чек/ })).toHaveCount(0)
})

test('продолжение оплаты прямо на тарифах, уход из профиля прекращает опрос', async ({ page }) => {
  const account = { id: randomUUID(), email: 'billing@example.test', isAdmin: false, isPro: false }
  let reads = 0
  await page.route('**/api/v1/**', async route => {
    const request = route.request()
    if (request.url().endsWith('/session')) return route.fulfill({ json: { account, csrf: 'sample' } })
    if (!request.url().endsWith('/billing')) return route.fulfill({ json: { projects: [] } })
    if (request.method() === 'POST') {
      expect(request.postDataJSON()).toEqual({mode:'test'})
      return route.fulfill({ json: { status: 'pending' } })
    }
    reads++
    return route.fulfill({ json: { enabled: true, checkoutEnabled:true, mode:'test', rows: [{
      id: 'existing', created_at: '2026-01-01T00:00:00Z', status: 'pending',
      refunded: '0.00'
    }] } })
  })
  await page.goto('/pricing')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Продолжить оплату' }).click()
  await expect(page.getByText(/Ждём подтверждения/)).toBeVisible()
  const before = reads
  await page.getByRole('button', { name: 'Открыть мои проекты' }).click()
  await expect(page).toHaveURL(/\/projects$/)
  await page.waitForTimeout(3300)
  expect(reads).toBe(before)
})

test('Главная доступна из проектов после входа и перезагрузки', async ({ page }) => {
  await page.goto('/')
  await signIn(page)
  await page.getByRole('button', { name: 'СкринПак, главная' }).click()
  await expect(page).toHaveURL('/')
  await expect(page.locator('main.landing')).toBeVisible()
  await page.reload()
  const projects = page.getByRole('navigation', { name: 'Навигация' }).getByRole('button', { name: 'Мои проекты' })
  await expect(projects).toBeVisible()
  await expect(page.locator('main.landing')).toBeVisible()
  await projects.click()
  await expect(page.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
})
