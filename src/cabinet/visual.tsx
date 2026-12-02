import { useEffect, useRef, type ReactNode } from 'react'

const icons = import.meta.glob('../../cabinet-handoff/ui/icons/*.png', { eager: true, import: 'default', query: '?url' }) as Record<string, string>

export function CabinetIcon({ name }: { name: string }) {
  return <img className={`cabinet-icon icon-${name}`} src={icons[`../../cabinet-handoff/ui/icons/${name}.png`]} alt="" />
}

export function CabinetMenu({ label, className = '', summary, children }: {
  label: string; className?: string; summary: ReactNode; children: ReactNode
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const menu = ref.current
    if (!menu) return
    const outside = (event: PointerEvent) => {
      if (!event.composedPath().includes(menu)) menu.open = false
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [])
  return <details ref={ref} className={`project-menu ${className}`} onKeyDown={event => {
    if (event.key === 'Escape' && event.currentTarget.open) {
      event.preventDefault()
      event.currentTarget.open = false
      event.currentTarget.querySelector('summary')?.focus()
    }
  }} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
  }}>
    <summary aria-label={label}>{summary}</summary>
    <div onClick={event => {
      if (!(event.target as HTMLElement).closest('button')) return
      const menu = ref.current
      if (menu) {
        menu.querySelector('summary')?.focus()
        menu.open = false
      }
    }}>{children}</div>
  </details>
}
