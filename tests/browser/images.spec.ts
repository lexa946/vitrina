import { expect, test } from '@playwright/test'

test('B: восемь ориентаций JPEG и PNG eXIf, неподвижный кадр APNG', async ({ page }) => {
  await page.goto('http://localhost:4174/')
  const result = await page.evaluate(async () => {
    const { decodeSource } = await import('/src/rendering/images.ts') as typeof import('../../src/rendering/images')
    const canvas = new OffscreenCanvas(120, 80)
    const ctx = canvas.getContext('2d')!
    const colors = ['#fa3030', '#30dc30', '#3040f0', '#fadc30']
    colors.forEach((color, i) => {
      ctx.fillStyle = color
      ctx.fillRect(i % 2 * 60, i < 2 ? 0 : 40, 60, 40)
    })
    const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
    const png = await canvas.convertToBlob()
    const exif = (orientation: number) => new Uint8Array([
      73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0,
      orientation, 0, 0, 0, 0, 0, 0, 0,
    ])
    function chunk(tag: string, data: Uint8Array) {
      const bytes = new Uint8Array(data.length + 12)
      const view = new DataView(bytes.buffer)
      view.setUint32(0, data.length)
      bytes.set(new TextEncoder().encode(tag), 4)
      bytes.set(data, 8)
      let checksum = -1
      for (const byte of bytes.subarray(4, -4)) {
        checksum ^= byte
        for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ (checksum & 1 ? 0xedb88320 : 0)
      }
      view.setUint32(bytes.length - 4, (checksum ^ -1) >>> 0)
      return bytes
    }
    const getSample = async (blob: Blob) => {
      const { bitmap, header } = await decodeSource(blob)
      const { width, height } = bitmap
      const target = new OffscreenCanvas(width, height).getContext('2d')!
      target.drawImage(bitmap, 0, 0)
      bitmap.close()
      const samples = [[15, 15], [width - 16, 15], [15, height - 16], [width - 16, height - 16]]
      const order = samples.map(([x, y]) => {
        const [r, g, b] = target.getImageData(x, y, 1, 1).data
        if (r > 170 && g > 170) return 'Y'
        if (r > g && r > b) return 'R'
        return g > b ? 'G' : 'B'
      }).join('')
      return { w: width, h: height, raw: [header.width, header.height], order }
    }
    const orientations: Record<string, Awaited<ReturnType<typeof getSample>>[]> = { jpeg: [], png: [] }
    for (let value = 1; value <= 8; value++) {
      const jpegMarker = new Uint8Array([255, 225, 0, 34, 69, 120, 105, 102, 0, 0])
      for (const [mime, blob] of Object.entries({
        jpeg: new Blob([jpeg.slice(0, 2), jpegMarker, exif(value), jpeg.slice(2)], { type: 'image/jpeg' }),
        png: new Blob([png.slice(0, 33), chunk('eXIf', exif(value)), png.slice(33)], { type: 'image/png' }),
      })) {
        orientations[mime].push(await getSample(blob))
      }
    }
    // APNG whose default image is the unanimated IDAT raster.
    const control = chunk('acTL', new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1]))
    const animated = new Blob([png.slice(0, 33), control, png.slice(33)], { type: 'image/png' })
    return { orientations, animated: await getSample(animated) }
  })
  const orders = ['RGBY', 'GRYB', 'YBGR', 'BYRG', 'RBGY', 'BRYG', 'YGBR', 'GYRB']
  for (const format of ['jpeg', 'png']) {
    expect(result.orientations[format]).toEqual(orders.map((order, i) => ({
      w: i < 4 ? 120 : 80, h: i < 4 ? 80 : 120, raw: [120, 80], order,
    })))
  }
  expect(result.animated).toEqual({ w: 120, h: 80, raw: [120, 80], order: 'RGBY' })
})
