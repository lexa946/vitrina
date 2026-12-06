import type { RefObject } from 'react'

type Paint = { draw: () => void; discard: () => void }
type Member = { canvas: HTMLCanvasElement; paint?: Paint }

export function frameBatch(strip: RefObject<HTMLDivElement | null>) {
  const members = new Set<Member>()
  let scheduled = 0
  let published = false

  const visible = (canvas: HTMLCanvasElement | null) => {
    if (!canvas || !strip.current) return false
    const area = strip.current.getBoundingClientRect()
    const rect = canvas.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0 && rect.right > area.left && rect.left < area.right &&
      rect.bottom > Math.max(0, area.top) && rect.top < Math.min(window.innerHeight, area.bottom)
  }

  const flush = () => {
    scheduled = 0
    if ([...members].some(member => !member.paint && visible(member.canvas))) return
    published = true
    for (const member of members) {
      if (!member.paint) continue
      members.delete(member)
      const paint = member.paint
      member.paint = undefined
      paint.draw()
    }
  }
  const schedule = () => { if (!scheduled) scheduled = requestAnimationFrame(flush) }

  return {
    visible,
    join(canvas: HTMLCanvasElement | null) {
      if (published || !canvas) return
      const member: Member = { canvas }
      members.add(member)
      return {
        ready(paint: Paint) {
          if (!members.has(member)) { paint.discard(); return }
          if (published) {
            members.delete(member)
            paint.draw()
            return
          }
          member.paint = paint
          schedule()
        },
        cancel() {
          member.paint?.discard()
          members.delete(member)
          if (members.size && !published) schedule()
        },
      }
    },
  }
}

export type FrameBatch = ReturnType<typeof frameBatch>
