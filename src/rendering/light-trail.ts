// One continuous path in 270 × 480 units per slide. Only the camera moves.
export function drawLightTrail(ctx: OffscreenCanvasRenderingContext2D, index: number, count: number,
  palette: Record<string, string>) {
  const { backgroundStart, backgroundEnd, accent, secondaryAccent } = palette
  ctx.save()
  ctx.scale(4, 4)
  ctx.translate(-270 * index, 0)
  const bg = ctx.createLinearGradient(0, 0, 0, 480)
  bg.addColorStop(0, backgroundStart)
  bg.addColorStop(1, backgroundEnd)
  ctx.fillStyle = bg
  ctx.fillRect(index * 270, 0, 270, 480)
  function haze(x: number, y: number, radius: number, color: string) {
    const fog = ctx.createRadialGradient(x, y, 0, x, y, radius)
    fog.addColorStop(0, color + '85')
    fog.addColorStop(1, color + '00')
    ctx.fillStyle = fog
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
  }
  haze(192, 318, 236, accent)
  haze(413, 348, 176, secondaryAccent)
  const end = Math.max(1080, count * 270)
  const gradient = ctx.createLinearGradient(0, 0, end, 0)
  gradient.addColorStop(0, accent)
  gradient.addColorStop(454 / end, secondaryAccent)
  for (let x = 842; x < end; x += 540) {
    haze(x, 270, 258, accent)
    gradient.addColorStop(x / end, accent)
    gradient.addColorStop(Math.min(1, (x + 238) / end), secondaryAccent)
  }
  ctx.globalCompositeOperation = 'lighter'
  ctx.shadowColor = accent
  ctx.shadowBlur = 52
  for (let i = 4; i >= 0; i--) {
    ctx.beginPath()
    ctx.moveTo(-10, 380 + i * 8)
    ctx.bezierCurveTo(170, 420, 234, 225 + i * 14, 362, 288 + i * 9)
    ctx.bezierCurveTo(490, 351 + i * 4, 396, 432, 339 + i * 6, 385)
    ctx.bezierCurveTo(282 + i * 12, 338, 513, 411 - i * 13, 637, 278 - i * 9)
    ctx.bezierCurveTo(761, 145 - i * 5, 858, 444 - i * 14, 1090, 305 - i * 9)
    // Reflect the outgoing tangent at every join, including the first extension.
    for (let x = 1090; x < end; x += 540) {
      ctx.bezierCurveTo(x + 116, 235.5 - i * 6.5, x + 170, 242 + i * 4, x + 270, 312 + i * 6)
      ctx.bezierCurveTo(x + 370, 382 + i * 8, x + 424, 374.5 - i * 11.5, x + 540, 305 - i * 9)
    }
    ctx.globalAlpha = i ? .54 : 1
    ctx.lineWidth = i ? 1 : 4
    ctx.strokeStyle = gradient
    ctx.stroke()
    if (!i) {
      ctx.strokeStyle = '#FFEAFF'
      ctx.lineWidth = 1.5
      ctx.stroke()
    }
  }
  ctx.restore()
}
