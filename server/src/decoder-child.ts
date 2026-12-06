import sharp from 'sharp'
import { prepareSource } from '../../src/rendering/images'

sharp.cache(false)
sharp.concurrency(1)

process.once('message', async (message: { bytes: Buffer; kind: 'source' | 'thumbnail' }) => {
  try {
    const source = await prepareSource(new Blob([new Uint8Array(message.bytes)]))
    const { header, width, height } = source
    if (message.kind === 'thumbnail' && (header.mime !== 'image/jpeg' || width !== 180 || height !== 320 ||
      header.width !== 180 || header.height !== 320 || message.bytes.length > 128 * 1024)) throw Error('Thumbnail')
    const pipe = sharp(await source.blob.arrayBuffer(), { limitInputPixels: 16_000_000, failOn: 'warning' })
    const metadata = await pipe.metadata()
    if (metadata.width !== header.width || metadata.height !== header.height ||
      (metadata.format === 'jpeg' ? 'image/jpeg' : metadata.format === 'png' ? 'image/png' : '') !== header.mime) throw Error('Format')
    await pipe.stats()
    process.send?.({ mime: header.mime, rawWidth: header.width, rawHeight: header.height, width, height }, () => process.disconnect())
  } catch {
    process.send?.(null, () => process.disconnect())
  }
})
