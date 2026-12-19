import { useEffect, useRef, useState } from 'react'
import { api, ApiError, cabinetEnabled, cabinetOrigin, type Credentials, type Identity } from './api'
import * as cloud from './session'

export const accountChannel = cabinetEnabled ? new BroadcastChannel('skrinpak:account') : undefined

export function useCabinetIdentity(getCredentials: () => Credentials | null,
  accept: (credentials: Credentials, initial: boolean) => Promise<void>, onError: (reason: unknown) => void) {
  const [ready, setReady] = useState(!cabinetEnabled || location.origin !== cabinetOrigin)
  const callbacks = useRef({ getCredentials, accept, onError })
  callbacks.current = { getCredentials, accept, onError }
  const account = getCredentials()?.account
  const refreshSession = useRef<() => Promise<void>>(async () => {})
  useEffect(() => {
    if (!cabinetEnabled || location.origin !== cabinetOrigin) return
    let active = true
    let controller: AbortController | undefined
    async function refresh(initial: boolean) {
      controller?.abort()
      const request = controller = new AbortController()
      const previous = callbacks.current.getCredentials()
      try {
        const identity = await api<Identity>('/session', { signal: request.signal })
        if (!active || request.signal.aborted || callbacks.current.getCredentials() !== previous) return
        if (previous && (!identity.account || previous.account.id !== identity.account.id)) {
          callbacks.current.onError(new ApiError(401, 'SignInRequired'))
        } else if (identity.account && identity.csrf && (previous?.csrf !== identity.csrf || previous.account.isPro !== identity.account.isPro || previous.account.proExpiresAt !== identity.account.proExpiresAt || previous.account.isAdmin !== identity.account.isAdmin) && !cloud.getState().locked) {
          await callbacks.current.accept({ account: identity.account, csrf: identity.csrf }, initial)
        }
      } catch { /* The guest workspace remains usable while the cabinet is offline. */ }
      finally {
        if (active && !request.signal.aborted) setReady(true)
      }
    }
    const onFocus = () => refresh(false)
    refreshSession.current = onFocus
    void refresh(true)
    window.addEventListener('focus', onFocus)
    accountChannel?.addEventListener('message', onFocus)
    return () => {
      active = false
      controller?.abort()
      window.removeEventListener('focus', onFocus)
      accountChannel?.removeEventListener('message', onFocus)
    }
  }, [])
  useEffect(() => {
    if (!account?.isPro || !account.proExpiresAt || account.isAdmin) return
    const end = Date.parse(account.proExpiresAt)
    let timer: number
    let active = true
    const check = async () => {
      const delay = end - Date.now()
      if (delay <= 0) await refreshSession.current()
      if (active) timer = window.setTimeout(check, delay <= 0 ? 30000 : Math.min(delay, 2147483647))
    }
    void check()
    return () => { active = false; clearTimeout(timer) }
  }, [account?.isPro, account?.proExpiresAt, account?.isAdmin])
  return ready
}

export function useCabinetOpening(getCredentials: () => Credentials | null, onOpened: () => void) {
  const opening = useRef<AbortController | null>(null)
  const abortOpening = () => opening.current?.abort()
  async function openProject(id: string, parentSignal?: AbortSignal) {
    parentSignal?.throwIfAborted()
    const current = getCredentials()
    if (!current) throw new ApiError(401, 'SignInRequired')
    abortOpening()
    const controller = new AbortController()
    opening.current = controller
    const signal = parentSignal ? AbortSignal.any([parentSignal, controller.signal]) : controller.signal
    try {
      await cloud.open(id, current, signal)
      signal.throwIfAborted()
      onOpened()
    } finally {
      if (opening.current === controller) opening.current = null
    }
  }
  return { openProject, abortOpening }
}
