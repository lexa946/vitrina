import { expect, it } from 'vitest'
import { caseProfile } from '../src/rendering/phone-table'

it('mirrors the visible side for opposite camera angles', () => {
  const left = caseProfile(640, -17, 30, 7)
  const right = caseProfile(640, 8, -30, 7)
  expect(left.x).toBeLessThan(0)
  expect(right.x).toBeCloseTo(-left.x)
  expect(right.y).toBeCloseTo(left.y)
})

it('scales the case and projected depth with screen width', () => {
  const small = caseProfile(500, -5, 24, 8)
  const large = caseProfile(1000, -5, 24, 8)
  expect(large.x).toBeCloseTo(2 * small.x)
  expect(large.y).toBeCloseTo(2 * small.y)
  expect(large.scale).toBeCloseTo(2 * small.scale)
})

it('shows less depth on a gently rotated close-up than on a perspective phone', () => {
  const closeUp = caseProfile(760, -7, 0, 4)
  expect(Math.abs(closeUp.x)).toBeLessThan(Math.abs(caseProfile(760, -17, 30, 7).x))
  expect(caseProfile(760, 0, 0, 0).x).toBe(0)
})
