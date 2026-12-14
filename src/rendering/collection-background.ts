type Canvas = OffscreenCanvasRenderingContext2D
type Palette = Record<string, string>

// The right edge of decor-04 has a 446px band centered at y=1132,
// descending by about 0.1px per horizontal pixel. Match its tangent.
export function drawAcidExtension(ctx: Canvas, index: number, palette: Palette) {
  const offset = (index - 4) * 1080
  const y = (x: number) => 1132 + 196 * (Math.cos(.17) - Math.cos(.17 + x / 340))
    + 42 * (1 - Math.cos(x / 660))
  ctx.save()
  ctx.beginPath()
  for (let x = -24; x <= 1104; x += 4) ctx.lineTo(x, y(offset + x) - 223)
  // Vertical slices preserve the original band's thickness on steeper slopes.
  for (let x = 1104; x >= -24; x -= 4) ctx.lineTo(x, y(offset + x) + 223)
  ctx.closePath()
  ctx.fillStyle = palette.accent
  ctx.fill()
  ctx.beginPath()
  for (let x = -24; x <= 1104; x += 4) ctx.lineTo(x, y(offset + x))
  ctx.lineWidth = 8
  ctx.strokeStyle = palette.secondaryAccent
  ctx.stroke()
  ctx.restore()
}

export function drawCollectionGradient(ctx: Canvas, index: number, count: number, palette: Palette) {
  ctx.save()
  ctx.scale(1080 * count, 1920)
  ctx.translate(-index / count, 0)
  const gradient = ctx.createLinearGradient(0, 0, 1, .2)
  gradient.addColorStop(0, palette.backgroundStart)
  gradient.addColorStop(1, palette.backgroundEnd)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 1, 1)
  const light = ctx.createLinearGradient(0, 0, 1, .2)
  light.addColorStop(0, '#FFFFFF00')
  light.addColorStop(.46, '#FFFFFF45')
  light.addColorStop(1, '#FFFFFF00')
  ctx.fillStyle = light
  ctx.fillRect(0, 0, 1, 1)
  ctx.restore()
}

export function drawCollectionCircles(ctx: Canvas, index: number, count: number, palette: Palette) {
  ctx.save()
  ctx.translate(-1080 * index, 0)
  ctx.fillStyle = palette.secondaryAccent
  for (let i = 1; i < count; i++) {
    const phase = i * 2.3
    ctx.globalAlpha = .24
    ctx.beginPath()
    ctx.arc(i * 1080 + 540, 1240 + 145 * Math.cos(phase), 520, 0, 2 * Math.PI)
    ctx.fill()
    if (i === count - 1) continue
    ctx.globalAlpha = .42
    ctx.beginPath()
    ctx.arc((i + 1) * 1080, 1440 + 265 * Math.sin(phase), 208, 0, 2 * Math.PI)
    ctx.fill()
  }
  ctx.restore()
}
