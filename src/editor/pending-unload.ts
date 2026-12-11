export function pendingUnload(isDirty: () => boolean) {
  const warn = (event: BeforeUnloadEvent) => {
    event.preventDefault()
    event.returnValue = ''
  }

  return () => {
    window.removeEventListener('beforeunload', warn)
    if (isDirty()) window.addEventListener('beforeunload', warn)
  }
}
