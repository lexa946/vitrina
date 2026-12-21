import { afterEach, expect, test, vi } from 'vitest'
import { forgetTemplate, rememberTemplate, selectedTemplate } from '../src/cabinet/pro-intent'

afterEach(() => vi.unstubAllGlobals())

test('выбор привязан к первому аккаунту и очищается при смене, отказе и истечении срока', () => {
  let raw = ''
  vi.stubGlobal('sessionStorage', {
    setItem: (_: string, value: string) => { raw = value },
    getItem: () => raw,
    removeItem: () => { raw = '' },
  })
  rememberTemplate('panorama')
  expect(selectedTemplate('one')?.id).toBe('panorama')
  expect(selectedTemplate()).toBeUndefined()
  expect(selectedTemplate('one')?.id).toBe('panorama')
  expect(selectedTemplate('two')).toBeUndefined()
  expect(raw).toBe('')
  rememberTemplate('clean')
  expect(selectedTemplate()).toBeUndefined()
  raw = JSON.stringify({ id: 'unknown', expires: Date.now() + 10000 })
  expect(selectedTemplate()).toBeUndefined()
  raw = JSON.stringify({ id: 'panorama', expires: Date.now() - 1 })
  expect(selectedTemplate()).toBeUndefined()
  rememberTemplate('panorama')
  forgetTemplate()
  expect(selectedTemplate()).toBeUndefined()
})
