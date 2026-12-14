type Canvas = OffscreenCanvasRenderingContext2D

export function drawTable(ctx: Canvas, index: number, count: number, colors: Record<string, string>) {
  const width = count * 1080
  ctx.save()
  ctx.translate(-index * 1080, 0)
  const base = ctx.createLinearGradient(0, 0, width, 1920)
  base.addColorStop(0, colors.backgroundStart)
  base.addColorStop(1, colors.backgroundEnd)
  ctx.fillStyle = base
  ctx.fillRect(index * 1080, 0, 1080, 1920)
  ctx.translate(.08 * width, 0)
  ctx.scale(width, 1920)
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1.12)
  light.addColorStop(0, colors.secondaryAccent)
  light.addColorStop(1, colors.secondaryAccent + '00')
  ctx.fillStyle = light
  ctx.fillRect(-.08, 0, 1, 1)
  ctx.restore()
}

export const casePadding = 52

// Draw in the plane of the screen so the camera, edges and controls share its projection.
export function tableCase(screen: OffscreenCanvas, metal: string, position: number) {
  const { width: w, height: h } = screen
  const result = new OffscreenCanvas(w + 2 * casePadding, h + 2 * casePadding)
  const ctx = result.getContext('2d', { willReadFrequently: true })!
  ctx.translate(casePadding, casePadding)
  function rect(x: number, y: number, width: number, height: number, r: number, color: string) {
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, r)
    ctx.fillStyle = color
    ctx.fill()
  }
  rect(-35, -20, w + 70, h + 70, 97, '#323240')
  for (const y of [345, 494]) rect(-44, y, 14, 118, 7, metal)
  rect(-35, -35, w + 70, h + 70, 97, metal)
  ctx.globalAlpha = Math.abs(.5 - position) * .32
  ctx.fillStyle = position < .5 ? '#FFFFFF' : '#000000'
  ctx.fill()
  ctx.globalAlpha = 1
  rect(-27, -27, w + 54, h + 54, 89, '#101115')
  ctx.drawImage(screen, 0, 0)
  rect(w * .4, 12, w * .2, 51, 26, '#090A0D')
  rect(w * .57 - 10, 28, 20, 20, 10, '#282B46')
  rect(w * .34, h - 24, w * .32, 10, 5, '#19191C')
  return result
}
