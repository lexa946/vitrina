import { expect, test } from 'vitest'
import { wrapText, fieldText } from '../src/rendering/render-text'

test('wraps long words by grapheme and preserves paragraph breaks', () => {
  expect(wrapText('Привет\n\nе\u0308ж', 3, s => s.length)).toEqual(['При','вет','','е\u0308ж'])
  expect(fieldText('е\u0308\r\nЁ', () => { throw Error('missing glyph') })).toBe('ё\nЁ')
})
