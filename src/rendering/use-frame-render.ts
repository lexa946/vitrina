import { useEffect, useRef, useState, type RefObject } from 'react'
import { messageFor } from '../error-message'
import type { FrameBatch } from './frame-batch'
import { frameRenderKey } from './frame-render-key'
import type { RenderTarget } from './render'
import type { RenderWarning } from './render-warning'
import { work } from './worker-client'

export type RenderedFrame = (warnings: RenderWarning[], target: RenderTarget) => void

export function useFrameRender(ref: RefObject<HTMLCanvasElement | null>, draw: (canvas: HTMLCanvasElement, bitmap: ImageBitmap) => void,
  target: RenderTarget, width: number, priority: number, live: boolean, retain: boolean, onRendered?: RenderedFrame, batch?: FrameBatch) {
  const callbacks = useRef(onRendered)
  callbacks.current = onRendered
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const pending = useRef<((signal: AbortSignal) => Promise<void>) | null>(null)
  const running = useRef<AbortController | null>(null)
  const key = frameRenderKey(target)
  const latest = useRef(key)
  latest.current = key
  const pictureId = target.project.id + ':' + target.frame.id
  const latestPicture = useRef(pictureId)
  latestPicture.current = pictureId
  const paintedFrame = useRef<string | undefined>(undefined)
  useEffect(() => () => {
    pending.current = null
    running.current?.abort()
    running.current = null
  }, [])
  useEffect(() => {
    const member = batch?.join(ref.current)
    const render = async (signal: AbortSignal) => {
      try {
        const { bitmap, warnings } = await work('render', { target, width, reuseBase: Boolean(batch) }, signal,
          batch ? () => priority + (batch.visible(ref.current) ? 6 : -2) : priority)
        const paint = () => {
          if (ref.current && !signal.aborted && (live ? latestPicture.current === pictureId : latest.current === key)) {
            draw(ref.current, bitmap)
            paintedFrame.current = pictureId
            setError('')
            if (latest.current === key) callbacks.current?.(warnings, target)
          } else bitmap.close()
        }
        if (member && !signal.aborted) member.ready({ draw: paint, discard: () => bitmap.close() })
        else paint()
      } catch (failure) {
        if (!signal.aborted && latest.current === key && !pending.current) setError(messageFor(failure))
      }
    }
    if (ref.current && paintedFrame.current !== pictureId) ref.current.width = ref.current.width
    if (live) {
      // Draw the completed frame immediately and keep only the latest waiting input.
      pending.current = render
      if (running.current) return
      const controller = running.current = new AbortController()
      void (async () => {
        try {
          while (pending.current && !controller.signal.aborted) {
            const next = pending.current
            pending.current = null
            await next(controller.signal)
          }
        } finally {
          if (running.current === controller) running.current = null
        }
      })()
      return
    }
    const controller = new AbortController()
    setError('')
    if (!retain && ref.current) ref.current.width = ref.current.width
    const scheduled = batch ? requestAnimationFrame(() => { void render(controller.signal) }) : 0
    if (!batch) void render(controller.signal)
    return () => {
      cancelAnimationFrame(scheduled)
      controller.abort()
      member?.cancel()
    }
  }, [key, width, priority, live, retain, attempt, batch])
  return { error, retry: () => setAttempt(value => value + 1) }
}
