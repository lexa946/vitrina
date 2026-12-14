// Coordinates are shared across the series in 270 × 480 design units.
export function fanY(x: number, line: number) {
  const u = 2 * Math.PI * x / 810
  return 105 + 47 * Math.cos(1.52 * u + .45) + line * (4 + 17 * Math.sin(u - .5) ** 2)
}

export function drawFan(ctx: OffscreenCanvasRenderingContext2D, index: number,
  colors: Record<string, string>, gap: number, opacity: number) {
  const start = index * 270
  ctx.save()
  ctx.scale(ctx.canvas.width / 270, ctx.canvas.height / 480)
  ctx.translate(-start, 0)
  const bg = ctx.createLinearGradient(320, 0, 490, 480)
  bg.addColorStop(0, colors.backgroundStart)
  bg.addColorStop(1, colors.backgroundEnd)
  ctx.fillStyle = bg
  ctx.fillRect(start, 0, 270, 480)
  ctx.strokeStyle = colors.accent
  for (let line = -3; line <= 3; line++) {
    ctx.beginPath()
    // Continue past both edges so the stroke joins without visible end caps.
    for (let x = start - 2; x <= start + 272; x++) ctx.lineTo(x, fanY(x, line))
    ctx.lineWidth = line === 0 ? 1.35 : .85
    ctx.globalAlpha = (.55 - .09 * Math.abs(line)) * opacity / 100
    ctx.stroke()
  }
  ctx.fillStyle = colors.secondaryAccent
  for (let x = start + 5; x < start + 270; x += 10) {
    const edge = fanY(x, 3) + gap
    for (let y = 103; y < 480; y += 10) {
      const t = Math.min(1, (y - edge) / 32)
      if (t <= 0) continue
      ctx.globalAlpha = .38 * opacity / 100 * Math.min(1, (480 - y) / 110) * t * t * (3 - 2 * t)
      ctx.beginPath()
      ctx.arc(x, y, 1, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
}
