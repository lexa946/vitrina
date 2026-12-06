import type { Format } from '../model'

export const inputLimits = { bytes: 12_000_000, pixels: 16_000_000, side: 8192 }
export const outputLimit = 3_000_000
export const exportSize = { width: 1080, height: 1920 }
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
const sof = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]

type Header = { mime: 'image/png' | 'image/jpeg'; width: number; height: number }
const read = async (blob: Blob, start: number, length: number) =>
  new Uint8Array(await blob.slice(start, start + length).arrayBuffer())

export async function inspectImage(blob: Blob): Promise<Header> {
  const first = await read(blob, 0, 33)
  if (pngSignature.every((byte, i) => byte === first[i])) {
    if (first.length < 33 || String.fromCharCode(...first.subarray(12, 16)) !== 'IHDR') {
      throw Error('DecodeFailed')
    }
    const header = new DataView(first.buffer)
    if (header.getUint32(8) !== 13) throw Error('DecodeFailed')
    return { mime: 'image/png', width: header.getUint32(16), height: header.getUint32(20) }
  }
  if (first[0] !== 255 || first[1] !== 216) throw Error('UnsupportedFormat')
  // Walk segments by offset, reading at most nine bytes per segment.
  let offset = 2
  for (let segment = 0; offset + 4 <= blob.size && segment < 4096; segment++) {
    const part = await read(blob, offset, 9)
    if (part[0] !== 255) break
    const tag = part[1]
    if (tag === 255) { offset++; continue }
    if (tag === 217 || tag === 218 || tag === 0) break
    if (tag === 1 || (tag >= 208 && tag <= 215)) { offset += 2; continue }
    const size = part[2] * 256 + part[3]
    if (size < 2 || offset + 2 + size > blob.size) break
    if (sof.includes(tag) && size >= 8) {
      return { mime: 'image/jpeg', height: part[5] * 256 + part[6], width: part[7] * 256 + part[8] }
    }
    offset += size + 2
  }
  throw Error('DecodeFailed')
}

function readExif(data: Uint8Array) {
  if (data.length < 8) return 1
  const le = data[0] === 73 && data[1] === 73
  if (!le && !(data[0] === 77 && data[1] === 77)) return 1
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (view.getUint16(2, le) !== 42) return 1
  const start = view.getUint32(4, le)
  if (start + 2 > data.length) return 1
  const total = view.getUint16(start, le)
  for (let i = 0; i < total; i++) {
    const offset = start + 2 + i * 12
    if (offset + 12 > data.length) break
    if (view.getUint16(offset, le) === 274 && view.getUint16(offset + 2, le) === 3 &&
        view.getUint32(offset + 4, le) === 1) {
      const orientation = view.getUint16(offset + 8, le)
      return orientation >= 1 && orientation <= 8 ? orientation : 1
    }
  }
  return 1
}

// Remove APNG animation chunks while preserving the original IDAT image and ICC/EXIF chunks.
async function preparePng(blob: Blob) {
  let start = 0
  let offset = 8
  let orientation = 1
  let foundData = false
  const ranges: Blob[] = []
  for (let chunk = 0; offset + 12 <= blob.size && chunk < 65536; chunk++) {
    const bytes = await read(blob, offset, 8)
    const length = new DataView(bytes.buffer).getUint32(0)
    const end = offset + length + 12
    if (end > blob.size) break
    const tag = String.fromCharCode(...bytes.subarray(4))
    if (tag === 'IDAT') foundData = true
    if (tag === 'acTL' || tag === 'fcTL' || tag === 'fdAT') {
      if (start < offset) ranges.push(blob.slice(start, offset))
      start = end
    }
    if (tag === 'eXIf') orientation = readExif(await read(blob, offset + 8, Math.min(65536, length)))
    if (tag === 'IEND' && length === 0 && foundData) {
      if (!start) return { blob, orientation }
      ranges.push(blob.slice(start, end))
      return { blob: new Blob(ranges, { type: 'image/png' }), orientation }
    }
    offset = end
  }
  throw Error('DecodeFailed')
}

async function jpegOrientation(blob: Blob) {
  let offset = 2
  for (let segment = 0; offset + 4 <= blob.size && segment < 4096; segment++) {
    const bytes = await read(blob, offset, 10)
    if (bytes[0] !== 255 || bytes[1] === 0xda || bytes[1] === 0xd9) break
    if (bytes[1] === 255) { offset++; continue }
    if (bytes[1] === 1 || (bytes[1] >= 208 && bytes[1] <= 215)) { offset += 2; continue }
    const length = bytes[2] * 256 + bytes[3]
    if (length < 2 || offset + length + 2 > blob.size) break
    if (length >= 16 && bytes[1] === 0xe1 && String.fromCharCode(...bytes.subarray(4)) === 'Exif\0\0') {
      return readExif(await read(blob, offset + 10, length - 8))
    }
    offset += length + 2
  }
  return 1
}

export async function prepareSource(original: Blob) {
  if (original.size > inputLimits.bytes) throw Error('InputBytes')
  const header = await inspectImage(original)
  const { width, height, mime } = header
  if (!width || !height) throw Error('DecodeFailed')
  if (width > inputLimits.side || height > inputLimits.side || width * height > inputLimits.pixels) {
    throw Error('InputDimensions')
  }
  const prepared = mime === 'image/png' ? await preparePng(original) :
    { blob: original, orientation: await jpegOrientation(original) }
  const swap = prepared.orientation >= 5
  return { header, blob: prepared.blob, width: swap ? height : width, height: swap ? width : height }
}

export async function decodeSource(original: Blob) {
  const prepared = await prepareSource(original)
  const bitmap = await createImageBitmap(prepared.blob, {
    imageOrientation: 'from-image', colorSpaceConversion: 'default',
  }).catch(() => { throw Error('DecodeFailed') })
  if (bitmap.width !== prepared.width || bitmap.height !== prepared.height) {
    bitmap.close()
    throw Error('OrientationFailed')
  }
  return { header: prepared.header, bitmap }
}

export async function validateOutput(blob: Blob, format: Format) {
  const mime = format === 'png' ? 'image/png' : 'image/jpeg'
  const header = await inspectImage(blob).catch(() => null)
  if (!header || blob.type !== mime || header.mime !== mime) return 'WRONG_FORMAT'
  if (header.width !== exportSize.width || header.height !== exportSize.height) return 'WRONG_DIMENSIONS'
  if (blob.size > outputLimit) return 'OverLimit'
  return null
}
