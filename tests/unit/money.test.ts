import { describe, expect, it } from 'vitest'
import {
  addQuantity,
  formatQuantity,
  isStepOf,
  linePaise,
  parseRupeesToPaise,
  parseStock,
  wholeSteps,
} from '../../src/lib/format'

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
  it('accepts numbers with up to 3 decimals', () => {
    expect(parseStock('7')).toBe(7)
    expect(parseStock(' 0 ')).toBe(0)
    expect(parseStock('1.5')).toBe(1.5)
    expect(parseStock('.25')).toBe(0.25)
    expect(parseStock('2.125')).toBe(2.125)
    for (const bad of ['', '.', '-1', '1.2345', 'x', '99999999999']) expect(parseStock(bad), bad).toBeNull()
  })
})

describe('quantities', () => {
  it('adds without float drift', () => {
    expect(addQuantity(0.1, 0.2)).toBe(0.3)
    expect(addQuantity(0.5, -0.25)).toBe(0.25)
  })
  it('shows the unit, except for plain counts', () => {
    expect(formatQuantity(2, 'numbers')).toBe('2')
    expect(formatQuantity(1.25, 'kg')).toBe('1.25 kg')
    expect(formatQuantity(0.1 + 0.2, 'kg')).toBe('0.3 kg')
  })
  it('knows the steps and how many fit in stock', () => {
    expect(isStepOf(0.75, 0.25)).toBe(true)
    expect(isStepOf(0.3, 0.25)).toBe(false)
    expect(isStepOf(0.3, 0.1)).toBe(true)
    expect(wholeSteps(1.1, 0.25)).toBe(1)
    expect(wholeSteps(0.2, 0.25)).toBe(0)
  })
  it('rounds a line like Postgres round(quantity * price)', () => {
    expect(linePaise(0.25, 12050)).toBe(3013)
    expect(linePaise(1.005, 100)).toBe(101)
    expect(linePaise(3, 12000)).toBe(36000)
  })
})
