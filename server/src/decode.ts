import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { CabinetError, type Kind } from './contracts'

export type ImageInfo = { mime: 'image/png' | 'image/jpeg'; rawWidth: number; rawHeight: number; width: number; height: number }
let active = 0

export async function decode(bytes: Buffer, kind: Kind): Promise<ImageInfo> {
  if (active >= 2) throw new CabinetError(429, 'DecoderBusy')
  active++
  try {
    return await new Promise<ImageInfo>((resolve, reject) => {
      const child = fork(fileURLToPath(new URL('./decoder-child.ts', import.meta.url)), {
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced',
        execArgv: [...process.execArgv.filter(flag => flag !== '--test'), '--max-old-space-size=96'],
      })
      const timeout = setTimeout(() => {
        child.kill()
        reject(new CabinetError(503, 'DecoderUnavailable'))
      }, 20_000)
      const unavailable = () => reject(new CabinetError(503, 'DecoderUnavailable'))
      child.once('error', unavailable)
      child.once('exit', () => { clearTimeout(timeout); unavailable() })
      child.once('message', (message: ImageInfo | null) => {
        if (message) resolve(message)
        else reject(new CabinetError(422, 'InvalidImage'))
      })
      child.send({ bytes, kind }, error => { if (error) unavailable() })
    })
  } finally { active-- }
}
