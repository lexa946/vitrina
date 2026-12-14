import { startGuestSeries } from '../guest-series'
import { expect, test } from '@playwright/test'
import path from 'node:path'

const fixtures = ['01-today', '02-calendar', '03-projects'].map(file => path.resolve(`assets/punkt-screens/${file}.png`))
const startButton = 'Создать серию'

test('C: параллельный старт, передача блокировки и отложенная замена', async ({ context }) => {
  const first = await context.newPage()
  const second = await context.newPage()
  await Promise.all([first.goto('/'), second.goto('/')])
  await Promise.all([
    startGuestSeries(first),
    startGuestSeries(second),
  ])
  const firstWon = await first.getByRole('heading', { name: 'Загрузите скриншоты' }).isVisible()
  const owner = firstWon ? first : second
  const other = firstWon ? second : first
  await expect(other.getByText('Черновик редактируется в другой вкладке.')).toBeVisible()
  const pending = await context.newPage()
  await pending.goto('/')
  await pending.getByRole('button', { name: startButton }).click()
  await owner.locator('input[type=file]').setInputFiles(fixtures)
  await owner.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(owner.getByText('Черновик сохранён')).toBeVisible()
  await other.getByRole('button', { name: 'Взять редактирование' }).click()
  await expect(other.getByText('Черновик редактируется в другой вкладке.')).toBeVisible()
  await other.getByRole('button', { name: 'Открыть сохранённую серию' }).click()
  await expect(other.getByRole('option')).toHaveCount(3)
  await other.getByLabel('Имя приложения').fill('Из второй вкладки')
  await expect(other.getByLabel('Имя приложения')).toHaveValue('')
  await owner.getByLabel('Имя приложения').fill('Первый проект')
  await expect(owner.getByText('Черновик сохранён')).toBeVisible()
  await owner.close()
  await other.getByRole('button', { name: 'Взять редактирование' }).click()
  await expect(other.getByLabel('Имя приложения')).toHaveValue('Первый проект')
  await other.getByRole('button', { name: 'СкринПак, главная' }).click()
  await expect(other.locator('.home-copy .primary')).toHaveText('Продолжить черновик')
  await expect(other.getByRole('button', { name: startButton })).toHaveCount(0)
  await other.getByRole('button', { name: 'Попробовать на примере' }).click()
  await expect(other.locator('.editor')).toBeVisible()
  await other.locator('.demo-banner').getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(other.getByLabel('Имя приложения')).toHaveValue('Первый проект')
  await expect(other.getByRole('option')).toHaveCount(3)
  await expect(other.locator('.demo-banner')).toHaveCount(0)
  await other.getByRole('button', { name: 'СкринПак, главная' }).click()
  await pending.getByRole('article').first().getByRole('button').click()
  pending.once('dialog', dialog => dialog.accept())
  await pending.getByRole('button', { name: 'Использовать шаблон' }).click()
  await expect(pending.getByText('Принято 0 из 10')).toBeVisible()
  const observing = await context.newPage()
  await observing.goto('/')
  await observing.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(observing.getByLabel('Имя приложения')).toHaveValue('Первый проект')
  await expect(observing.getByRole('option')).toHaveCount(3)
  await pending.locator('input[type=file]').setInputFiles(fixtures[2])
  await expect(pending.getByText('Черновик сохранён')).toBeVisible()
  await observing.reload()
  await observing.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(observing.getByText('Принято 1 из 10')).toBeVisible()
  await expect(observing.locator('.filename')).toHaveText('03-projects.png')
})

test('C: реальный abort после записи сохраняет HEAD и хеши, конфликт отклоняется', async ({ page }) => {
  await page.goto('http://localhost:4174/')
  await startGuestSeries(page)
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  const results = await page.evaluate(async () => {
    const storage = await import('/src/storage.ts') as typeof import('../../src/storage')
    const model = await import('/src/model.ts') as typeof import('../../src/model')
    const before = (await storage.loadDraft())!
    const previous = before.sources.get(before.snapshot.project.frames[1].sourceId)!
    const replacement = { ...previous, id: crypto.randomUUID(), name: 'замена.png' }
    const project = model.apply(before.snapshot.project, {
      type: 'replace', id: before.snapshot.project.frames[1].id, source: replacement,
    })
    const next = { ...before.snapshot, project }
    const sources = new Map([...before.sources, [replacement.id, replacement]])
    const hashes = async (data: typeof before) => Promise.all([...data.sources].map(async ([id, source]) => ({
      id, hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await source.blob.arrayBuffer()))),
    })))
    let aborted = false
    try { await storage.commitDraft(before.head, next, sources, abort => abort()) }
    catch (error) { aborted = error instanceof DOMException && error.name === 'AbortError' }
    let exceeded = false
    try {
      await storage.commitDraft(before.head, next, sources, () => { throw new DOMException('Quota', 'QuotaExceededError') })
    } catch (error) { exceeded = error instanceof DOMException && error.name === 'QuotaExceededError' }
    const after = (await storage.loadDraft())!
    const equal = JSON.stringify(before.head) === JSON.stringify(after.head) &&
      JSON.stringify(before.snapshot) === JSON.stringify(after.snapshot) &&
      JSON.stringify(await hashes(before)) === JSON.stringify(await hashes(after))
    const committed = await storage.commitDraft(after.head, next, sources)
    let conflict = false
    try { await storage.commitDraft(before.head, next, sources) }
    catch (error) { conflict = error instanceof Error && error.message === 'HeadConflict' }
    return { aborted, exceeded, equal, conflict, revisionAdvanced: committed.revision === before.head.revision + 1 }
  })
  expect(results).toEqual({ aborted: true, exceeded: true, equal: true, conflict: true, revisionAdvanced: true })
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(page.locator('.source-row').nth(1)).toContainText('замена.png')
})

test('C: ошибка записи видна, экспорт текущего состояния и повтор сохранения доступны', async ({ page }) => {
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put
    window.addEventListener('acceptance:abort-next-draft', () => {
      IDBObjectStore.prototype.put = function (value, key) {
        const request = original.call(this, value, key)
        if (this.name === 'drafts') {
          IDBObjectStore.prototype.put = original
          request.addEventListener('success', () => this.transaction.abort(), { once: true })
        }
        return request
      }
    })
  })
  await page.goto('/')
  await startGuestSeries(page)
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('acceptance:abort-next-draft')))
  await page.getByLabel('Имя приложения').fill('Изменение во вкладке')
  await expect(page.getByText('Черновик не сохранён')).toBeVisible()
  const demo = process.env.SKRINPAK_ACCEPTANCE_DIR
  if (demo) await page.screenshot({ path: `${demo}/storage-error.png` })
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Скачать ZIP' })).toBeEnabled()
  await expect(page.getByRole('dialog')).toContainText('Изменение во вкладке')
  await page.getByRole('button', { name: 'Закрыть экспорт' }).click()
  await page.getByRole('button', { name: 'Вернуться к редактированию' }).click()
  await page.getByRole('button', { name: 'Повторить сохранение' }).click()
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  await page.reload()
  await page.getByRole('button', { name: 'Продолжить черновик' }).click()
  await expect(page.getByLabel('Имя приложения')).toHaveValue('Изменение во вкладке')
})

test('гостевой черновик: блокировка, отмена и удаление вместе с исходниками', async ({ page, context }) => {
  await page.goto('/')
  const remove = page.getByRole('button', { name: 'Удалить черновик' })
  await expect(remove).toHaveCount(0)
  await startGuestSeries(page)
  await page.locator('input[type=file]').setInputFiles(fixtures)
  await expect(page.getByText('Черновик сохранён')).toBeVisible()
  const other = await context.newPage()
  await other.goto('/')
  await other.getByRole('button', { name: 'Удалить черновик' }).click()
  await expect(other.getByText(/Закройте редактор/)).toBeVisible()
  await page.getByRole('button', { name: 'СкринПак, главная' }).click()
  page.once('dialog', dialog => dialog.dismiss())
  await remove.click()
  await expect(page.getByRole('button', { name: 'Продолжить черновик' })).toBeEnabled()
  await page.reload()
  page.once('dialog', dialog => dialog.accept())
  await remove.click()
  await expect(page.getByRole('button', { name: startButton })).toBeEnabled()
  await expect(other.getByRole('button', { name: startButton })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: startButton })).toBeEnabled()
  await expect(remove).toHaveCount(0)
  expect(await page.evaluate(async () => {
    function result<T>(request: IDBRequest<T>) {
      return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    }
    const db = await result(indexedDB.open('skrinpak'))
    const tx = db.transaction(['drafts', 'sources'])
    try { return await Promise.all(['drafts', 'sources'].map(name => result(tx.objectStore(name).count()))) }
    finally { db.close() }
  })).toEqual([0, 0])
})
