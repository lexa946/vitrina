import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, test } from '@playwright/test'

const evidence = process.env.SKRINPAK_TEXT_RENDER_PROBE
const fixtures = ['01-today', '02-calendar', '03-projects'].map(name =>
  path.resolve(`assets/punkt-screens/${name}.png`))

test('проба: повторная отрисовка после изменения текста', async ({ page }) => {
  test.skip(!evidence, 'Запускается с SKRINPAK_TEXT_RENDER_PROBE для измерений на стенде.')
  await page.addInitScript(() => {
    const paints: number[] = []
    Object.assign(window, { textRenderPaints: paints })
    const original = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      Reflect.apply(original, this, args)
      if (this.canvas.closest('.editor-frame.selected')) paints.push(performance.now())
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.locator('.template-card:has(.template-art.offset)').getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await expect(page.locator('.editor-frame.selected canvas')).toHaveAttribute('width', '1080')
  const field = page.getByLabel('Заголовок кадра')
  const times: number[] = []
  for (let index = 0; index < 11; index++) {
    const { start, before } = await field.evaluate((input: HTMLInputElement | HTMLTextAreaElement, index) => {
      const paints = (window as unknown as { textRenderPaints: number[] }).textRenderPaints
      const before = paints.length
      const start = performance.now()
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!
      setter.call(input, `Текст ${index}`)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return { start, before }
    }, index)
    await expect.poll(() => page.evaluate(() =>
      (window as unknown as { textRenderPaints: number[] }).textRenderPaints.length)).toBeGreaterThan(before)
    const paint = await page.evaluate(() => (window as unknown as { textRenderPaints: number[] }).textRenderPaints.at(-1)!)
    if (index) times.push(paint - start)
  }
  const sorted = [...times].sort((a, b) => a - b)
  const result = { browser: await page.evaluate(() => navigator.userAgent), median: sorted[4], p95: sorted[9], samples: times }
  await mkdir(evidence!, { recursive: true })
  await writeFile(path.join(evidence!, 'text-render.json'), JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result))
})
