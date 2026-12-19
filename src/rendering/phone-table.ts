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

export const casePadding = 80

type CaseProfile = { x: number; y: number; scale: number }

// Express the visible metal edge in the screen plane, before perspective projection.
export function caseProfile(width: number, rotation: number, yaw: number, pitch: number, thickness = .085): CaseProfile {
  const rad = Math.PI / 180
  const side = yaw ? -Math.sin(yaw * rad) : Math.sin(rotation * rad) * 2
  return {
    x: width * thickness * side,
    y: width * thickness * Math.sin(pitch * rad),
    scale: width / 760,
  }
}

// Draw in the plane of the screen so the camera, edges and controls share its projection.
export function tableCase(screen: OffscreenCanvas, metal = '#858798', position = .5, tilt = 0, profile?: CaseProfile) {
  const { width, height } = screen
  const scale = profile?.scale ?? 1
  const w = width / scale, h = height / scale
  const result = new OffscreenCanvas(width + 2 * casePadding, height + 2 * casePadding)
  const ctx = result.getContext('2d', { willReadFrequently: true })!
  ctx.translate(casePadding, casePadding)
  ctx.scale(scale, scale)
  function rect(x: number, y: number, width: number, height: number, r: number, color: string | CanvasGradient) {
    ctx.beginPath()
    ctx.roundRect(x, y, width, height, r)
    ctx.fillStyle = color
    ctx.fill()
  }
  if (tilt) {
    // Extrude the rounded outline in local coordinates before projecting the device.
    const drop = profile ? profile.y / scale : 19
    const depth = profile ? profile.x / scale : Math.sign(tilt) * Math.min(37, w * .064) * Math.min(1, .6 + Math.abs(tilt) / 20)
    const side = ctx.createLinearGradient(0, -35, 0, h + 55)
    side.addColorStop(0, '#232433')
    side.addColorStop(.045, '#d6d9e8')
    side.addColorStop(.09, metal)
    side.addColorStop(.28, '#353746')
    side.addColorStop(.64, metal)
    side.addColorStop(.9, '#303140')
    side.addColorStop(.954, '#b7bbcb')
    side.addColorStop(1, '#161724')
    for (let i = 12; i >= 0; i--) {
      rect(-35 + depth * i / 12, -35 + drop * i / 12, w + 70, h + 70, 97, i === 12 ? '#171826' : side)
    }
    const edge = depth < 0 ? -35 + depth : w + 35
    for (const y of [h * .1, h * .9]) rect(edge, y, Math.abs(depth), 6, 1, '#282938')
    const button = edge + Math.abs(depth) * .22
    for (const y of depth < 0 ? [.24, .35] : [.31]) {
      const length = h * (depth < 0 ? .078 : .115)
      rect(button, y * h, Math.abs(depth) * .56, length, 8, '#171821')
      rect(button + 2, y * h + 2, Math.abs(depth) * .56 - 3, length - 6, 6, metal)
      rect(button + 3, y * h + 6, 2, length - 14, 1, '#e1e4f1')
    }
  } else {
    rect(-35, profile ? -35 : -20, w + 70, h + 70, 97, '#323240')
    for (const y of [h * .24, h * .35]) rect(-44, y, 14, 118, 7, metal)
  }
  rect(-35, -35, w + 70, h + 70, 97, metal)
  ctx.globalAlpha = Math.abs(.5 - position) * .32
  ctx.fillStyle = position < .5 ? '#FFFFFF' : '#000000'
  ctx.fill()
  ctx.globalAlpha = 1
  if (tilt) {
    const rim = ctx.createLinearGradient(0, 0, w, h)
    rim.addColorStop(0, '#ffffffcc')
    rim.addColorStop(.27, '#13152499')
    rim.addColorStop(.68, '#ffffff99')
    rim.addColorStop(1, '#151621bb')
    ctx.strokeStyle = rim
    ctx.lineWidth = 4
    ctx.stroke()
  }
  rect(-27, -27, w + 54, h + 54, 89, '#101115')
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(0, 0, w, h, 62)
  ctx.clip()
  ctx.drawImage(screen, 0, 0, w, h)
  ctx.restore()
  rect(w * .4, 12, w * .2, 51, 26, '#090A0D')
  rect(w * .57 - 10, 28, 20, 20, 10, '#282B46')
  rect(w * .34, h - 24, w * .32, 10, 5, '#19191C')
  return result
}
