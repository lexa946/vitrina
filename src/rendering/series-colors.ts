type Palette = Record<string, string>
const rgb = (hex: string) => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16))

function colorRange(original: Palette, palette: Palette, first: string, last: string) {
  const start = rgb(original[first])
  const direction = rgb(original[last]).map((value, channel) => value - start[channel])
  const lengthSquared = direction.reduce((sum, value) => sum + value * value, 0) || 1
  const startDelta = rgb(palette[first]).map((value, channel) => value - start[channel])
  const delta = rgb(palette[last]).map((value, channel) =>
    value - start[channel] - direction[channel] - startDelta[channel])
  return { start, direction, lengthSquared, startDelta, delta }
}

type Range = ReturnType<typeof colorRange>

function position(range: Range, red: number, green: number, blue: number) {
  const { direction, start, lengthSquared } = range
  const dot = (red - start[0]) * direction[0] + (green - start[1]) * direction[1] + (blue - start[2]) * direction[2]
  return Math.max(0, Math.min(1, dot / lengthSquared))
}

export function recolorBackground(data: Uint8ClampedArray, original: Palette, palette: Palette) {
  const range = colorRange(original, palette, 'backgroundStart', 'backgroundEnd')
  for (let offset = 0; offset < data.length; offset += 4) {
    const mix = position(range, data[offset], data[offset + 1], data[offset + 2])
    for (let channel = 0; channel < 3; channel++) {
      data[offset + channel] += range.startDelta[channel] + mix * range.delta[channel]
    }
  }
}

function decorDelta(ranges: Range[], red: number, green: number, blue: number) {
  let nearest = ranges[0]
  let bestDistance = Infinity
  let bestMix = 0
  for (const range of ranges) {
    const mix = position(range, red, green, blue)
    const { start, direction } = range
    const distance = (red - start[0] - mix * direction[0]) ** 2 +
      (green - start[1] - mix * direction[1]) ** 2 + (blue - start[2] - mix * direction[2]) ** 2
    if (distance < bestDistance) {
      nearest = range
      bestMix = mix
      bestDistance = distance
    }
  }
  return nearest.startDelta.map((value, channel) => value + bestMix * nearest.delta[channel])
}

export function recolorDecor(data: Uint8ClampedArray, original: Palette, palette: Palette, roles: string[]) {
  const ranges = roles.length === 1 ? [colorRange(original, palette, roles[0], roles[0])] :
    roles.flatMap((first, index) => roles.slice(index + 1).map(last => colorRange(original, palette, first, last)))
  const cache = new Map<number, number[]>()
  for (let offset = 0; offset < data.length; offset += 4) {
    if (!data[offset + 3]) continue
    const red = data[offset], green = data[offset + 1], blue = data[offset + 2]
    const key = (red << 16) | (green << 8) | blue
    let delta = cache.get(key)
    if (!delta) {
      delta = decorDelta(ranges, red, green, blue)
      cache.set(key, delta)
    }
    for (let channel = 0; channel < 3; channel++) data[offset + channel] += delta[channel]
  }
}
