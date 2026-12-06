import { useEffect, useRef, useState } from 'react'
import type { FrameBatch } from './frame-batch'
import type { Source } from '../model'
import type { RenderTarget } from './render'
import { useFrameRender, type RenderedFrame } from './use-frame-render'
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
  live = false, retain = false, onRendered, batch }: {
  target: RenderTarget; primary?: boolean; width?: number; priority?: number; live?: boolean; retain?: boolean
  onRendered?: RenderedFrame; batch?: FrameBatch
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { frame, index } = target
  const { error, retry } = useFrameRender(ref, draw, target, width, priority, live, retain, onRendered, batch)
  return <>
    <canvas className="frame-picture" ref={ref} width={270} height={480} aria-label={frame.title || `Кадр ${index + 1}`} hidden={Boolean(error) && !retain} />
    {error && <span className="render-error">{error}
      <button onClick={event => { event.stopPropagation(); retry() }}>Повторить</button>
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
