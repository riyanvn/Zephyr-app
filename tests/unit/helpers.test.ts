import { describe, expect, it } from 'vitest'
import { isPasswordTooLong, isValidPhone, normalizePhone, phoneToEmail, signUp } from '../../src/lib/auth'
import { formatIST, formatRupees } from '../../src/lib/format'
import { compareApartments } from '../../src/lib/apartments'
import { PHONE_CASES } from '../phone-cases'

describe('isPasswordTooLong (bcrypt and GoTrue stop at 72 bytes)', () => {
  it('counts UTF-8 bytes, not characters', () => {
    expect(isPasswordTooLong('a'.repeat(72))).toBe(false)
    expect(isPasswordTooLong('a'.repeat(73))).toBe(true)
    expect(isPasswordTooLong('é'.repeat(36))).toBe(false)
    expect(isPasswordTooLong('é'.repeat(37))).toBe(true)
  })
})

describe('phone helpers (same table as public.normalize_phone in tests/db/profiles.test.ts)', () => {
  it.each(PHONE_CASES)('normalizePhone(%j) is %j', (input, expected) => {
    expect(normalizePhone(input)).toBe(expected)
    expect(isValidPhone(input)).toBe(expected !== null)
  })
  it('builds the internal email from the normalised phone', () => {
    expect(phoneToEmail('+91 98765-43210')).toBe('9876543210@residents.invalid')
    expect(phoneToEmail('9876543210')).toBe('9876543210@residents.invalid')
  })
  it('refuses to build an email from an invalid phone', () => {
    expect(() => phoneToEmail('12345')).toThrow('invalid_phone')
  })
})

describe('signUp checks before any network call', () => {
  const ok = { fullName: 'Zara K', phone: '98765 43210', password: 'pass-123' }
  it.each([
    [{ ...ok, phone: '12345' }, 'invalid_phone'],
    [{ ...ok, password: 'abc' }, 'password_too_short'],
    [{ ...ok, password: 'x'.repeat(73) }, 'password_too_long'],
    [{ ...ok, fullName: '   ' }, 'invalid_full_name'],
  ])('%j fails with %s', async (input, code) => {
    await expect(signUp(input)).rejects.toThrow(code)
  })
})

describe('formatRupees', () => {
  it('formats paise as rupees', () => {
    expect(formatRupees(123450)).toBe('₹1,234.50')
    expect(formatRupees(0)).toBe('₹0.00')
    expect(formatRupees(5)).toBe('₹0.05')
  })
})

describe('formatIST', () => {
  it('shows Asia/Kolkata time', () => {
    const s = formatIST('2026-12-08T18:45:00Z')
    expect(s).toContain('9 Dec 2026')
    expect(s).toContain('12:15 am')
  })
})

describe('compareApartments', () => {
  it('sorts numerically aware', () => {
    expect(['10A', '2A', '2B', 'A101', '1'].sort(compareApartments)).toEqual([
      '1',
      '2A',
      '2B',
      '10A',
      'A101',
    ])
  })
})
