import type { RenderBase } from './render-base'
import type { RenderWarning } from './render-warning'

export type FrameScene = {
  layers: ReadonlyArray<() => void | Promise<void>>
  warnings: RenderWarning[]
  base?: { key: string; layerCount: number }
}

export async function drawFrameScene(scene: FrameScene, cache?: RenderBase) {
  const draw = async (start: number, end: number) => {
    for (let i = start; i < end; i++) await scene.layers[i]()
  }
  const base = cache && scene.base
  if (base) await cache(base.key, () => draw(0, base.layerCount))
  await draw(base ? base.layerCount : 0, scene.layers.length)
  return scene.warnings.filter(warning =>
    warning.code !== 'TEXT_CLIPPED' || warning.params.field !== 'title')
}
