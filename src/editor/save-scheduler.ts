export function saveScheduler(save: () => void, delay = 500) {
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    schedule() {
      clearTimeout(timer)
      timer = setTimeout(() => { timer = undefined; save() }, delay)
    },
    cancel() {
      clearTimeout(timer)
      timer = undefined
    },
  }
}
