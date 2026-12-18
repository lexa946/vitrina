import { useEffect, useRef, type ReactNode } from 'react'

const icons = import.meta.glob('../../assets/cabinet/icons/*.png', { eager: true, import: 'default', query: '?url' }) as Record<string, string>

const profilePaths = {
  cards: 'M6 17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v2 M9 9h11a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z M12 13h5m-5 3h3',
  admin: 'M3 3v18h18M8 16v-5m5 5V5m5 11V8',
  settings: 'M3 7h3m6 0h9M3 17h9m6 0h3 M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  transfer: 'M12 16V3m-5 5 5-5 5 5M4 14v5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  logout: 'M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5m-1-8h12m-5-5 5 5-5 5',
  down: 'm6 9 6 6 6-6',
}

export function ProfileIcon({ name }: { name: keyof typeof profilePaths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={profilePaths[name]} /></svg>
}

export function CabinetIcon({ name }: { name: string }) {
  return <img className={`cabinet-icon icon-${name}`} src={icons[`../../assets/cabinet/icons/${name}.png`]} alt="" />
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
