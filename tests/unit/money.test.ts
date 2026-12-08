import { describe, expect, it } from 'vitest'
import { parseRupeesToPaise, parseStock } from '../../src/lib/format'

describe('parseRupeesToPaise', () => {
  it('parses whole and decimal rupees exactly', () => {
    expect(parseRupeesToPaise('45.50')).toBe(4550)
    expect(parseRupeesToPaise('45')).toBe(4500)
    expect(parseRupeesToPaise('45.5')).toBe(4550)
    expect(parseRupeesToPaise('0')).toBe(0)
    expect(parseRupeesToPaise('0.05')).toBe(5)
    expect(parseRupeesToPaise('.5')).toBe(50)
    expect(parseRupeesToPaise('  12.00 ')).toBe(1200)
  })
  it('has no float error on the classic cases', () => {
    expect(parseRupeesToPaise('19.99')).toBe(1999)
    expect(parseRupeesToPaise('1.15')).toBe(115)
    expect(parseRupeesToPaise('0.29')).toBe(29)
    expect(parseRupeesToPaise('1234567.89')).toBe(123456789)
  })
  it('rejects negatives, more than 2 decimals, and non-numbers', () => {
    for (const bad of ['-1', '-0.50', '1.234', '1.', '', ' ', 'abc', '1e3', '1,000', '₹5', '1.2.3', '+5', 'NaN']) {
      expect(parseRupeesToPaise(bad), bad).toBeNull()
    }
  })
  it('rejects amounts too large for an int column', () => {
    expect(parseRupeesToPaise('99999999999')).toBeNull()
  })
})

describe('parseStock', () => {
  it('accepts whole numbers only', () => {
    expect(parseStock('7')).toBe(7)
    expect(parseStock(' 0 ')).toBe(0)
    for (const bad of ['', '-1', '1.5', 'x', '99999999999']) expect(parseStock(bad), bad).toBeNull()
  })
})
