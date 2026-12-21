import { useEffect, useRef, type ReactNode } from 'react'
import { CabinetIcon } from './visual'

export function Modal({ title, accessibleTitle = title, children, close, variant = '', titleIcon, hideClose }: {
  title: string; accessibleTitle?: string; children: ReactNode; close: () => void; variant?: string; titleIcon?: string; hideClose?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { ref.current?.showModal() }, [])
  return <dialog className={`export-dialog cabinet-dialog ${variant}`} ref={ref} aria-label={accessibleTitle} onCancel={event => {
    event.preventDefault()
    close()
  }}>
    <div className="dialog-heading">{titleIcon && <CabinetIcon name={titleIcon} />}<h2>{title}</h2>
      {!hideClose && <button className="icon-btn" type="button" onClick={close} aria-label="Закрыть"><CabinetIcon name="close" /></button>}</div>
    {children}
  </dialog>
}
