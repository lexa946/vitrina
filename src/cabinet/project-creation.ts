import { useRef, useState } from 'react'
import type { Project } from '../model'
import { api, type CloudHead, type Credentials } from './api'

type Attempt = { account: string; name: string; template: Project['template']; key: string }

export function useProjectCreation() {
  const attempt = useRef<Attempt | undefined>(undefined)
  const running = useRef<AbortSignal | undefined>(undefined)
  const [creating, setCreating] = useState(false)

  function accountChanged(account?: string) {
    if (attempt.current?.account !== account) attempt.current = undefined
    running.current = undefined
    setCreating(false)
  }

  async function create(
    name: string, template: Project['template'], auth: Credentials, signal: AbortSignal,
    apply: (head: CloudHead) => void,
  ) {
    if (signal.aborted || (running.current && !running.current.aborted)) return
    running.current = signal
    setCreating(true)
    try {
      const account = auth.account.id
      const previous = attempt.current
      if (!previous || previous.account !== account || previous.name !== name ||
        previous.template.id !== template.id || previous.template.version !== template.version) {
        attempt.current = { account, name, template, key: crypto.randomUUID() }
      }
      const head = await api<CloudHead>('/projects', { method: 'POST', key: attempt.current!.key,
        body: { projectName: name, template }, signal }, auth)
      signal.throwIfAborted()
      apply(head)
      attempt.current = undefined
    } finally {
      if (running.current === signal) {
        running.current = undefined
        setCreating(false)
      }
    }
  }

  return { create, reset: () => accountChanged(), accountChanged, creating,
    pending: (account: string) => attempt.current?.account === account ? attempt.current : undefined }
}
