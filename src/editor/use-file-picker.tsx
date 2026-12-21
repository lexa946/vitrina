import { useRef } from 'react'
import { addTarget, type ImportTarget } from './import-batch'
import { importFiles } from './editor-session'

export function useFilePicker(activeId: string | undefined, importing: boolean) {
  const fileInput = useRef<HTMLInputElement>(null)
  const fileContext = useRef<{ target: ImportTarget; retryId?: string; projectId?: string } | null>(null)
  function choose(target: ImportTarget = addTarget, retryId?: string) {
    if (!fileInput.current || importing) return
    fileContext.current = { target, retryId, projectId: activeId }
    fileInput.current.multiple = target.kind === 'add'
    fileInput.current.click()
  }
  const input = (
    <input type="file" ref={fileInput} hidden aria-label="Исходные скриншоты" accept="image/png,image/jpeg,.png,.jpg,.jpeg"
      multiple onChange={event => {
        const { target, retryId, projectId } = fileContext.current ?? { target: addTarget, projectId: activeId }
        fileContext.current = null
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (activeId === projectId) void importFiles(target.kind === 'add' ? files : files.slice(0, 1), target, retryId)
      }} />
  )
  return { choose, input }
}
