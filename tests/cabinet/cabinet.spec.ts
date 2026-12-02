import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { unzipSync } from 'fflate'

const fixtures = ['01-today', '02-calendar', '03-projects'].map(name =>
  path.resolve(`assets/punkt-screens/${name}.png`))
async function evidence(page: Page, name: string) {
  const folder = process.env.VITRINA_CABINET_EVIDENCE
  if (!folder) return
  await mkdir(folder, { recursive: true })
  await page.screenshot({ path: path.join(folder, name + '.png') })
}
const signIn = async (page: Page) => {
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Витрину' })
  const email = `qa-${randomUUID()}@vitrina.test`
  await form.getByLabel('Email').fill(email)
  await form.getByRole('button', { name: 'Получить код' }).click()
  const shown = form.getByLabel('ТЕСТОВЫЙ код')
  await expect(shown).toHaveText(/^\d{6}$/)
  await expect(form.getByRole('button', { name: /Новый код через/ })).toBeDisabled()
  await evidence(page, 'test-code')
  await form.getByLabel('Одноразовый код').fill((await shown.textContent())!)
  await form.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
  return email
}

async function zip(page: Page) {
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Скачать ZIP' }).click()
  const data = unzipSync(await readFile((await (await pending).path())!))
  expect(Object.keys(data)).toEqual(['01-frame.png', '02-frame.png', '03-frame.png'])
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
}

test('тестовый вход, нулевая серия, ZIP, второе устройство, копия и удаление', async ({ browser, page }) => {
  await page.goto('/')
  await signIn(page)
  await page.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.getByRole('button', { name: 'Мои проекты' }).click()
  await expect(page.getByText('Нет кадров')).toBeVisible()
  await page.getByRole('button', { name: 'Продолжить загрузку' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByLabel('Заголовок кадра').fill('Версия для кабинета')
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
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

  const device = await browser.newContext({ storageState: await page.context().storageState(), baseURL: 'http://localhost:5180' })
  try {
    const remote = await device.newPage()
    await remote.goto('/')
    await expect(remote.getByRole('heading', { name: 'Мои проекты' })).toBeVisible()
    await remote.getByLabel('Действия проекта Проект без названия').click()
    await remote.getByRole('button', { name: 'Дублировать' }).click()
    await remote.getByLabel('Название проекта').fill('Следующий релиз')
    await remote.getByRole('button', { name: 'Создать копию' }).click()
    const copy = remote.getByRole('article').filter({ hasText: 'Следующий релиз' })
    await expect(copy.getByText('Черновик', { exact: true })).toBeVisible()
    const original = remote.getByRole('article').filter({ hasText: 'Проект без названия' })
    await original.locator('summary').click()
    await original.getByRole('button', { name: 'Удалить' }).click()
    await remote.getByRole('dialog', { name: 'Удалить проект?' }).getByRole('button', { name: 'Удалить' }).click()
    await expect(original).toHaveCount(0, { timeout: 10_000 })
    await copy.getByRole('button', { name: 'Открыть в редакторе' }).click()
    await expect(remote.getByLabel('Заголовок кадра')).toHaveValue('Версия для кабинета')
    await zip(remote)
  } finally { await device.close() }
})

test('явный перенос гостевого черновика возобновляется после сбоя и перезагрузки', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Загрузить скриншоты' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures[0])
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.getByRole('button', { name: 'Витрина, главная' }).click()
  await signIn(page)
  let modal = page.getByRole('dialog', { name: 'Перенос локального черновика' })
  await modal.getByRole('button', { name: 'Не сейчас' }).click()
  await page.getByRole('button', { name: 'Перенести локальный черновик' }).click()
  let uploads = 0
  await page.route('**/api/v1/uploads/*/content', route => ++uploads >= 2 ? route.abort('failed') : route.continue())
  await modal.getByRole('button', { name: 'Сохранить в кабинете' }).click()
  await expect(modal.getByText(/Локальный черновик доступен/)).toBeVisible({ timeout: 20_000 })
  await page.unroute('**/api/v1/uploads/*/content')
  await page.reload()
  modal = page.getByRole('dialog', { name: 'Перенос локального черновика' })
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

test('конфликт двух открытых редакторов, правки проигравшего сохраняются копией', async ({ browser, page }) => {
  await page.goto('/')
  await signIn(page)
  await page.getByRole('button', { name: 'Создать проект' }).click()
  await expect(page.getByRole('heading', { name: 'Загрузите скриншоты' })).toBeVisible()
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  const device = await browser.newContext({ storageState: await page.context().storageState(), baseURL: 'http://localhost:5180' })
  try {
    const remote = await device.newPage()
    await remote.goto('/')
    await remote.getByRole('button', { name: 'Открыть в редакторе' }).click()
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
  await page.goto('/')
  const email = await signIn(page)
  await page.getByRole('button', { name: 'Создать проект' }).click()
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
      Origin: 'http://localhost:5180', 'X-CSRF-Token': identity.csrf, 'X-Vitrina-Account': identity.account.id,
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
  const pool = new Pool({ connectionString: 'postgresql://vitrina_probe:local-vitrina-probe-db@127.0.0.1:55443/vitrina_probe' })
  try {
    await pool.query("UPDATE cabinet_login_challenges SET created_at=now()-interval '61 seconds' WHERE email=$1", [email])
  } finally { await pool.end() }
  await expect(login.getByLabel('Email')).toHaveValue(email)
  await login.getByRole('button', { name: 'Получить код' }).click()
  const code = login.getByLabel('ТЕСТОВЫЙ код')
  await expect(code).toHaveText(/^\d{6}$/)
  await login.getByLabel('Одноразовый код').fill((await code.textContent())!)
  await login.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(page.getByText('Все изменения сохранены')).toBeVisible({ timeout: 20_000 })
  await expect(page.getByLabel('Заголовок кадра')).toHaveValue('Снимок после повторного входа')
  expect(new Set(seen).size).toBe(1)
  expect(seen).toHaveLength(2)
})

const profileRuns = Number(process.env.VITRINA_CABINET_MEASURE ?? 0)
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
      await signIn(page)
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
        await page.getByRole('button', { name: 'Создать проект' }).click()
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
        const picker = page.waitForEvent('filechooser')
        await page.getByRole('button', { name: 'Заменить исходник' }).click()
        const chooser = await picker
        start = performance.now()
        await chooser.setFiles(next)
        await expect(page.locator('.source-name')).toHaveText(next.name)
        await saved()
        samples.replacement.push(Math.round(performance.now() - start))
        await page.getByRole('button', { name: 'Мои проекты' }).click()
        await page.getByLabel('Действия проекта Проект без названия').click()
        await page.getByRole('button', { name: 'Удалить' }).click()
        await page.getByRole('dialog', { name: 'Удалить проект?' }).getByRole('button', { name: 'Удалить' }).click()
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
