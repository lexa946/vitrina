import { useEffect, useRef, useState } from 'react'
import type { Source } from './model'
import type { RenderTarget } from './render'
import { renderWarningMessage } from './render-warning'
import { messageFor } from './session'
import { work } from './worker-client'

export const emptySources = new Map<string, Source>()

function draw(canvas: HTMLCanvasElement, bitmap: ImageBitmap) {
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(bitmap, 0, 0)
  bitmap.close()
}

export function SourcePicture({ source, onReady }: { source: Source; onReady?: (ready: boolean) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    void work('source', source, controller.signal, onReady ? 4 : 0).then(bitmap => {
      if (ref.current && !controller.signal.aborted) {
        draw(ref.current, bitmap)
        onReady?.(true)
      }
      else bitmap.close()
    }).catch(() => { if (!controller.signal.aborted) onReady?.(false) })
    return () => controller.abort()
  }, [source, onReady])
  return <canvas ref={ref} aria-label={source.name} />
}

export function FramePicture({ target, primary = false, width = primary ? 1080 : 270, priority = primary ? 4 : 0,
  live = false, retain = false, onWarnings }: {
  target: RenderTarget; primary?: boolean; width?: number; priority?: number; live?: boolean; retain?: boolean
  onWarnings?: (warnings: string[]) => void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const callback = useRef(onWarnings)
  callback.current = onWarnings
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const pending = useRef<((signal: AbortSignal) => Promise<void>) | null>(null)
  const running = useRef<AbortController | null>(null)
  const { project, frame, source, index } = target
  const { template, series, frames } = project
  const { appName, gradientOverride, textColor } = series
  useEffect(() => () => {
    pending.current = null
    running.current?.abort()
    running.current = null
  }, [])
  useEffect(() => {
    const render = async (signal: AbortSignal) => {
      try {
        const { bitmap, warnings } = await work('render', { target, width }, signal, priority)
        if (ref.current && !signal.aborted) {
          draw(ref.current, bitmap)
          setError('')
          callback.current?.(warnings.map(renderWarningMessage))
        } else bitmap.close()
      } catch (failure) {
        if (!signal.aborted && !pending.current) setError(messageFor(failure))
      }
    }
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
    void render(controller.signal)
    return () => controller.abort()
  }, [appName, gradientOverride, textColor, frames.length, template, frame, source, index, priority, width, live, retain, attempt])
  return <>
    <canvas className="frame-picture" ref={ref} width={270} height={480} aria-label={frame.title || `Кадр ${index + 1}`} hidden={Boolean(error)} />
    {error && <span className="render-error">{error}
      <button onClick={event => { event.stopPropagation(); setAttempt(value => value + 1) }}>Повторить</button>
    </span>}
  </>
}

export function BlobPicture({ blob }: { blob: Blob }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const next = URL.createObjectURL(blob)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url ? <img src={url} alt="" /> : null
}
