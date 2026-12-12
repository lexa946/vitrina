import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const evidence = process.env.VITRINA_EDITOR_PROBE
const fixtures = ['01-today', '02-calendar', '03-projects', '04-focus', '05-progress']
  .map(name => path.resolve(`assets/punkt-screens/${name}.png`))
const p95 = (values: number[]) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1]

test('проба B: время публикации пяти карточек и десяти кадров в DOM', async ({ browser, page }) => {
  test.skip(!evidence, 'Запускается с VITRINA_EDITOR_PROBE для измерений на стенде.')
  test.setTimeout(180_000)
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон' }).click()
  const cdp = await browser.newBrowserCDPSession()
  async function memory(property: 'WorkingSet64' | 'PeakWorkingSet64' = 'WorkingSet64') {
    if (process.platform !== 'win32') return null
    try {
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo')
      const ids = processInfo.map((item: { id: number }) => item.id).filter(Number.isInteger)
      const result = execFileSync('powershell.exe', ['-NoProfile', '-Command',
        `$processIds=@(${ids.join(',')}); (Get-Process -Id $processIds -ErrorAction SilentlyContinue | Measure-Object ${property} -Sum).Sum`],
      { encoding: 'utf8', timeout: 12_000 }).trim()
      return result ? Number(result) : null
    } catch { return null }
  }
  const input = page.getByLabel('Скриншоты для примерки')
  await expect(page.locator('.catalog canvas')).toHaveCount(15)
  const idlePrivate = await memory() ?? await memory()
  await input.setInputFiles([...fixtures, ...fixtures])
  const measure = async (reopen: boolean) => page.evaluate(async reload => {
    if (reload) {
      const back = [...document.querySelectorAll('button')].find(item => item.textContent?.includes('Все шаблоны'))!
      back.click()
    }
    const waitingSince = performance.now()
    let start = reload ? waitingSince : undefined
    const result = { first: 0, cards: 0, reel: 0 }
    while (performance.now() - waitingSince < 25_000) {
      if (start === undefined && document.querySelector('.trial-preview')) start = performance.now()
      const elapsed = start === undefined ? 0 : performance.now() - start
      const ready = (selector: string) => document.querySelectorAll(`${selector} canvas[width="180"]`).length
      const count = ready('.catalog')
      if (count && !result.first) result.first = elapsed
      if (count === 5 && !result.cards) result.cards = elapsed
      if (ready('.trial-preview') === 10 && !result.reel) result.reel = elapsed
      if (result.first && result.cards && result.reel) return result
      await new Promise(resolve => requestAnimationFrame(resolve))
    }
    throw Error('Не дождались публикации результата примерки')
  }, reopen)
  const cold = await measure(false)
  const warm = []
  for (let iteration = 0; iteration < 20; iteration++) {
    await page.locator('.template-card:has(.template-art.clean)').getByRole('button', { name: 'Чистый фокус' }).click()
    warm.push(await measure(true))
  }
  const reactions = await page.evaluate(async () => {
    const control = document.querySelector<HTMLSelectElement>('[aria-label="Шаблон примерки"]')!
    const times = []
    for (let index = 0; index < 20; index++) {
      const start = performance.now()
      control.selectedIndex = (index + 1) % control.options.length
      control.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise(resolve => requestAnimationFrame(resolve))
      times.push(performance.now() - start)
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    return times
  })
  await page.getByLabel('Шаблон примерки').selectOption('clean')
  await expect(page.locator('.trial-preview canvas[width="180"]')).toHaveCount(10)
  await page.getByRole('button', { name: 'Сбросить примерку' }).click()
  await expect(page.locator('.trial-preview')).toHaveCount(0)
  await expect(page.locator('.catalog canvas[width="180"]')).toHaveCount(0)

  await input.evaluate(async (element: HTMLInputElement) => {
    const transfer = new DataTransfer()
    const canvas = new OffscreenCanvas(4000, 4000)
    const ctx = canvas.getContext('2d')!
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = `hsl(${i * 32} 65% 45%)`
      ctx.fillRect(0, 0, 4000, 4000)
      const gradient = ctx.createLinearGradient(0, 0, 4000, 4000)
      gradient.addColorStop(0, 'transparent')
      gradient.addColorStop(1, '#fff')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, 4000, 4000)
      const image = await canvas.convertToBlob({ type: 'image/jpeg', quality: .9 })
      transfer.items.add(new File([image], `large-${i}.jpg`, { type: image.type }))
    }
    canvas.width = canvas.height = 1
    element.files = transfer.files
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const heavy = await measure(false)
  const heavyPrivate = await memory()
  const heavyPeak = await memory('PeakWorkingSet64')
  await page.getByRole('button', { name: 'Сбросить примерку' }).click()
  await expect(page.locator('.catalog canvas[width="180"]')).toHaveCount(0)
  const resetPrivate = await memory()
  await cdp.detach()
  const result = { browser: browser.version(), dpr: await page.evaluate(() => devicePixelRatio), cold, heavy,
    warmP95: { first: p95(warm.map(item => item.first)), cards: p95(warm.map(item => item.cards)), reel: p95(warm.map(item => item.reel)) },
    reactionP95: p95(reactions), idlePrivate, heavyPrivate, heavyPeak, resetPrivate, warm }
  await mkdir(evidence!, { recursive: true })
  await writeFile(path.join(evidence!, 'probe-b.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result))
})
