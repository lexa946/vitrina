import type { Source } from '../model'
import { decodeSource } from './images'
let sourceCache: { id: string; bitmap: ImageBitmap } | undefined
const artCache = new Map<string, ImageBitmap>()
const artBlobs = new Map<string, Blob>()
// Enough for the largest series, without retaining every template tried in the editor.
const artBlobBudget = 12 * 1024 * 1024
let artBlobBytes = 0

export async function loadArt(url: string, tint?: string) {
  const key = tint ? JSON.stringify([url, tint]) : url
  const cached = artCache.get(key)
  if (cached) {
    artCache.delete(key)
    artCache.set(key, cached)
    return cached
  }
  // Keep one frame's layers so shared backgrounds survive until the next frame.
  if (artCache.size >= 4) {
    const oldest = artCache.keys().next().value!
    artCache.get(oldest)!.close()
    artCache.delete(oldest)
  }
  let blob = artBlobs.get(url)
  if (!blob) {
    const response = await fetch(url).catch(() => { throw Error('AssetUnavailable') })
    if (!response.ok) throw Error('AssetUnavailable')
    blob = await response.blob()
    if (blob.size <= artBlobBudget) {
      while (artBlobBytes + blob.size > artBlobBudget) {
        const oldest = artBlobs.keys().next().value!
        artBlobBytes -= artBlobs.get(oldest)!.size
        artBlobs.delete(oldest)
      }
      artBlobs.set(url, blob)
      artBlobBytes += blob.size
    }
  } else {
    artBlobs.delete(url)
    artBlobs.set(url, blob)
  }
  let bitmap = await createImageBitmap(blob).catch(() => { throw Error('AssetUnavailable') })
  if (tint) {
    const layer = new OffscreenCanvas(bitmap.width, bitmap.height)
    const ctx = layer.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = tint
    ctx.fillRect(0, 0, layer.width, layer.height)
    bitmap = layer.transferToImageBitmap()
  }
  artCache.set(key, bitmap)
  return bitmap
}

export function clearSource() {
  sourceCache?.bitmap.close()
  sourceCache = undefined
}

export function releaseBitmaps() {
  clearSource()
  for (const bitmap of artCache.values()) bitmap.close()
  artCache.clear()
  artBlobs.clear()
  artBlobBytes = 0
}
export async function sourceBitmap(source: Source) {
  if (sourceCache?.id !== source.id) {
    clearSource()
    sourceCache = { id: source.id, bitmap: (await decodeSource(source.blob)).bitmap }
  }
  return sourceCache.bitmap
}

export function thumbnail(bitmap: ImageBitmap | OffscreenCanvas, maxWidth: number): ImageBitmap {
  const width = Math.min(maxWidth, bitmap.width)
  const height = Math.max(1, Math.round(width * bitmap.height / bitmap.width))
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height)
  return canvas.transferToImageBitmap()
}
