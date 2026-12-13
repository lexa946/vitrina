import path from 'node:path'
import { expect, test } from '@playwright/test'

const fixtures = ['01-today', '02-calendar', '03-projects'].map(name =>
  path.resolve(`assets/punkt-screens/${name}.png`))

test('общий цвет публикуется для видимых кадров в одном цикле отрисовки', async ({ page }) => {
  await page.addInitScript(() => {
    const probe = { enabled: false, tick: 0, paints: [] as number[] }
    Object.assign(window, { colorPaintProbe: probe })
    type RenderRequest = {
      id: number
      task?: string
      input?: { target: { index: number; project: { series: { palettes?: { offset?: { custom?: { index?: string } } } } } } }
    }
    window.Worker = class extends Worker {
      private failId?: number
      private injected = false

      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options)
        this.addEventListener('message', event => {
          if (event.data.id === this.failId) event.data.error = 'RenderFailed'
        })
      }

      postMessage(request: RenderRequest, ...args: unknown[]) {
        if (!this.injected && request.task === 'render' && request.input?.target.index === 1 &&
            request.input.target.project.series.palettes?.offset?.custom?.index === '#258544') {
          this.injected = true
          this.failId = request.id
        }
        Reflect.apply(super.postMessage, this, [request, ...args])
      }
    }
    const tick = () => { probe.tick++; requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
    const draw = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      Reflect.apply(draw, this, args)
      if (probe.enabled && this.canvas.closest('.editor-frame')) probe.paints.push(probe.tick)
    }
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Выбрать шаблон', exact: true }).click()
  await page.locator('.template-card:has(.template-art.offset)').getByRole('button', { name: 'Смотреть шаблон' }).click()
  await page.getByRole('button', { name: 'Использовать шаблон' }).click()
  await page.getByLabel('Исходные скриншоты').setInputFiles(fixtures)
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  const canvases = page.locator('.editor-frame canvas')
  await expect(canvases).toHaveCount(3)
  await expect.poll(() => canvases.evaluateAll(elements => elements.every(element =>
    (element as HTMLCanvasElement).getContext('2d')!.getImageData(0, 0, 1, 1).data[3] === 255))).toBe(true)
  const before = await canvases.evaluateAll(elements => elements.map(element =>
    (element as HTMLCanvasElement).toDataURL()))
  const color = page.getByLabel('Номер кадра', { exact: true })
  await color.evaluate((element: HTMLInputElement) => {
    const probe = (window as unknown as { colorPaintProbe: { enabled: boolean } }).colorPaintProbe
    probe.enabled = true
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    for (const value of ['#142450', '#994722', '#aa1374']) {
      set.call(element, value)
      element.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  await expect(color).toHaveValue('#aa1374')
  const paints = () => page.evaluate(() =>
    (window as unknown as { colorPaintProbe: { paints: number[] } }).colorPaintProbe.paints)
  await expect.poll(async () => (await paints()).length).toBe(3)
  expect(new Set(await paints()).size).toBe(1)
  const after = await canvases.evaluateAll(elements => elements.map(element =>
    (element as HTMLCanvasElement).toDataURL()))
  expect(after.every((image, index) => image !== before[index])).toBe(true)

  await color.evaluate((element: HTMLInputElement) => {
    const probe = (window as unknown as { colorPaintProbe: { paints: number[] } }).colorPaintProbe
    probe.paints.length = 0
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, '#258544')
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const retry = page.getByRole('button', { name: 'Повторить', exact: true })
  await expect(retry).toBeVisible()
  expect(await paints()).toEqual([])
  expect(await canvases.evaluateAll(elements => elements.map(element =>
    (element as HTMLCanvasElement).toDataURL()))).toEqual(after)
  await retry.click()
  await expect.poll(async () => (await paints()).length).toBe(3)
  expect(new Set(await paints()).size).toBe(1)
})
