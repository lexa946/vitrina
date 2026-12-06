import { exportSize } from './images'

export type RenderBase = (key: string, draw: () => Promise<void>) => Promise<void>

const frameBytes = exportSize.width * exportSize.height * 4
const budget = 80 * 1024 * 1024
const entries = new Map<string, ImageBitmap>()
let owner: string | undefined

export function clearRenderBases() {
  for (const bitmap of entries.values()) bitmap.close()
  entries.clear()
  owner = undefined
}

export function renderBase(ctx: OffscreenCanvasRenderingContext2D, projectId: string): RenderBase {
  if (owner !== projectId) {
    clearRenderBases()
    owner = projectId
  }
  return async (key, draw) => {
    const cached = entries.get(key)
    if (cached) {
      entries.delete(key)
      entries.set(key, cached)
      ctx.drawImage(cached, 0, 0)
      return
    }
    await draw()
    while ((entries.size + 1) * frameBytes > budget) {
      const oldest = entries.keys().next().value!
      entries.get(oldest)!.close()
      entries.delete(oldest)
    }
    entries.set(key, await createImageBitmap(ctx.canvas))
  }
}
