export function drawSilkRibbon(ctx: OffscreenCanvasRenderingContext2D, index: number, colors: Record<string, string>) {
  const start = index * 270
  ctx.save()
  ctx.scale(ctx.canvas.width / 270, ctx.canvas.height / 480)
  ctx.translate(-start, 0)
  const gradient = ctx.createLinearGradient(0, 0, 0, 420)
  gradient.addColorStop(0, colors.backgroundStart)
  gradient.addColorStop(1, colors.backgroundEnd)
  ctx.fillStyle = gradient
  ctx.fillRect(start, 0, 270, 480)

  // Sample the same curves in series coordinates on both sides of every seam.
  function layer(fill: string, height: (x: number) => number) {
    ctx.beginPath()
    ctx.moveTo(start - 2, 482)
    for (let x = start - 2; x <= start + 272; x++) ctx.lineTo(x, height(x))
    ctx.lineTo(start + 272, 482)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
  }
  const { backgroundEnd, accent, secondaryAccent: panel } = colors
  const folds = [backgroundEnd + '72', '#FFFFFF45', panel + '42', backgroundEnd]
  folds.forEach((fill, i) => layer(fill, x => 200 + i * 30 + 58 * Math.sin(x * .014 + i * .6)))
  layer(accent, x => 322 + 17 * Math.cos(x * .022))
  layer(panel, x => 336 + 13 * Math.cos(x * .022 + .35))
  ctx.restore()
}
