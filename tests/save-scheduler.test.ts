import { afterEach, expect, it, vi } from 'vitest'
import { saveScheduler } from '../src/editor/save-scheduler'

afterEach(() => vi.useRealTimers())

it('saves once after the last edit and cancels pending work on leave', () => {
  vi.useFakeTimers()
  const save = vi.fn()
  const scheduler = saveScheduler(save)
  scheduler.schedule()
  vi.advanceTimersByTime(300)
  scheduler.schedule()
  vi.advanceTimersByTime(499)
  expect(save).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(save).toHaveBeenCalledOnce()
  scheduler.schedule()
  scheduler.cancel()
  vi.runAllTimers()
  expect(save).toHaveBeenCalledOnce()
})
