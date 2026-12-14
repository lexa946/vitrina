import { startGuestSeries } from '../guest-series'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { unzipSync } from 'fflate'

test('B: тяжёлый импорт 10 × 16 Мп и экспорт обоих форматов', async ({ page }) => {
  await page.goto('/')
  await startGuestSeries(page)
  const fixtures = await page.locator('input[type=file]').evaluate(async (input: HTMLInputElement) => {
    let seed = 0x2468ace1
    const next = () => {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      return seed >>> 0
    }
    const canvas = new OffscreenCanvas(4000, 4000)
    const ctx = canvas.getContext('2d')!
    const transfer = new DataTransfer()
    const metrics = []
    for (let i = 0; i < 10; i++) {
      const jpg = i >= 5
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      const background = ctx.createLinearGradient(0, 0, 4000, 4000)
      background.addColorStop(0, '#0c2d4a')
      background.addColorStop(1, '#e1c393')
      ctx.fillStyle = background
      ctx.fillRect(400, 0, 3600, 4000)
      const squares = jpg ? 16000 : 14000
      for (let n = 0; n < squares; n++) {
        ctx.fillStyle = `#${(next() & 0xffffff).toString(16).padStart(6, '0')}`
        const side = jpg ? 56 : 3
        ctx.fillRect(next() % 4000, next() % 4000, side, side)
      }
      const mime = jpg ? 'image/jpeg' : 'image/png'
      const encoded = await canvas.convertToBlob({ type: mime, quality: 0.9 })
      const orientation = i === 6 ? 6 : i === 8 ? 8 : 1
      const tagged = orientation === 1 ? encoded : new Blob([
        encoded.slice(0, 2),
        new Uint8Array([
          255, 225, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0,
          1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0,
        ]),
        encoded.slice(2),
      ], { type: mime })
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await tagged.arrayBuffer()))
      metrics.push({ bytes: tagged.size, sha256: Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') })
      transfer.items.add(new File([tagged], `heavy-${i + 1}.${jpg ? 'jpg' : 'png'}`, { type: mime }))
    }
    canvas.width = canvas.height = 1
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return metrics
  })
  expect(fixtures.every(item => item.bytes <= 12_000_000)).toBe(true)
  await expect(page.getByText('Принято 10 из 10')).toBeVisible({ timeout: 25_000 })
  await page.getByRole('button', { name: 'Продолжить', exact: true }).click()
  await page.getByRole('button', { name: 'Предпросмотр', exact: true }).click()
  const button = page.getByRole('button', { name: 'Скачать ZIP' })
  const metrics = []
  for (const format of ['png', 'jpg']) {
    const start = Date.now()
    if (format === 'png') await page.getByRole('button', { name: 'Экспорт', exact: true }).click()
    else await page.getByRole('button', { name: 'JPG', exact: true }).click()
    await expect(button).toBeEnabled({ timeout: 25_000 })
    const ms = Date.now() - start
    const download = page.waitForEvent('download')
    await button.click()
    const zip = unzipSync(await readFile((await (await download).path())!))
    expect(Object.keys(zip)).toHaveLength(10)
    metrics.push({ format, ms, maxBytes: Math.max(...Object.values(zip).map(file => file.length)) })
  }
  const dataset = createHash('sha256').update(fixtures.map(item => item.sha256).join('')).digest('hex')
  console.log(`B тяжёлый набор SHA-256 ${dataset}, max вход ${Math.max(...fixtures.map(item => item.bytes))}, ${JSON.stringify(metrics)}`)
})

test('B: реальный высокоэнтропийный PNG превышает ограничение веса', async ({ page }) => {
  await page.goto('http://localhost:4174/')
  const result = await page.evaluate(async () => {
    const { validateOutput } = await import('/src/rendering/images.ts') as typeof import('../../src/rendering/images')
    const canvas = new OffscreenCanvas(1080, 1920)
    const ctx = canvas.getContext('2d', { alpha: false })!
    const raster = ctx.createImageData(canvas.width, canvas.height)
    let seed = 0x13572468
    for (let i = 0; i < raster.data.length; i += 4) {
      seed ^= seed << 13
      seed ^= seed >>> 17
      seed ^= seed << 5
      raster.data[i] = seed & 255
      raster.data[i + 1] = (seed >>> 8) & 255
      raster.data[i + 2] = (seed >>> 16) & 255
      raster.data[i + 3] = 255
    }
    ctx.putImageData(raster, 0, 0)
    const blob = await canvas.convertToBlob({ type: 'image/png' })
    return { bytes: blob.size, issue: await validateOutput(blob, 'png') }
  })
  expect(result.bytes).toBeGreaterThan(3_000_000)
  expect(result.issue).toBe('OverLimit')
})
