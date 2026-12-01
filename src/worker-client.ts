import type { Request, TaskName, Tasks } from './worker'

type Job = {
  request: Request
  priority: number
  signal?: AbortSignal
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  detach: () => void
}

let worker: Worker | undefined
let running: Job | undefined
let timer: number
let nextId = 0
const queue: Job[] = []

function finish(error?: Error, output?: unknown) {
  window.clearTimeout(timer)
  const job = running
  running = undefined
  if (job) {
    job.detach()
    if (error || job.signal?.aborted) {
      if (output instanceof ImageBitmap) output.close()
      else if (output && typeof output === 'object' && 'bitmap' in output) (output.bitmap as ImageBitmap).close()
      job.reject(error ?? Error('Cancelled'))
    } else job.resolve(output)
  }
  pump()
}

function crash() {
  worker?.terminate()
  worker = undefined
  finish(Error('WorkerFailed'))
}

function pump() {
  if (running || !queue.length) return
  running = queue.shift()!
  try {
    if (!worker) {
      worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = event => {
        if (event.data.id !== running?.request.id) return
        finish(event.data.error ? Error(event.data.error) : undefined, event.data.output)
      }
      worker.onerror = crash
      worker.onmessageerror = crash
    }
    timer = window.setTimeout(crash, 45_000)
    worker.postMessage(running.request)
  } catch {
    crash()
  }
}

export function work<K extends TaskName>(task: K, input: Tasks[K]['input'], signal?: AbortSignal, priority = 0) {
  return new Promise<Tasks[K]['output']>((resolve, reject) => {
    if (signal?.aborted) return reject(Error('Cancelled'))
    const request = { id: ++nextId, task, input } as Request
    const cancel = () => {
      const index = queue.indexOf(job)
      if (index >= 0) {
        queue.splice(index, 1)
        job.detach()
      } else if (running === job) worker?.postMessage({ cancel: request.id })
      reject(Error('Cancelled'))
    }
    const job: Job = {
      request, priority, signal, resolve: value => resolve(value as Tasks[K]['output']), reject,
      detach: () => signal?.removeEventListener('abort', cancel),
    }
    signal?.addEventListener('abort', cancel, { once: true })
    queue.push(job)
    queue.sort((a, b) => b.priority - a.priority)
    pump()
  })
}
